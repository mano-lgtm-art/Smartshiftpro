const express = require('express');
const sqlite3 = require('sqlite3').verbose();
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'smartshift-pro-secret';
const DATABASE_PATH = path.join(__dirname, 'database.db');
const SCHEMA_PATH = path.join(__dirname, 'database.sql');
const SHIFTS = ['Morning', 'Afternoon', 'Night'];
const MAX_WORKING_DAYS_PER_MONTH = 26;
const MAX_SHIFT_LIMIT = 26;
const GOVERNMENT_HOLIDAYS = {
    2026: [
        { date: '2026-01-01', name: "New Year's Day" },
        { date: '2026-01-26', name: 'Republic Day' },
        { date: '2026-08-15', name: 'Independence Day' },
        { date: '2026-10-02', name: "Gandhi Jayanti" },
        { date: '2026-12-25', name: 'Christmas Day' }
    ],
    2027: [
        { date: '2027-01-01', name: "New Year's Day" },
        { date: '2027-01-26', name: 'Republic Day' },
        { date: '2027-08-15', name: 'Independence Day' },
        { date: '2027-10-02', name: "Gandhi Jayanti" },
        { date: '2027-12-25', name: 'Christmas Day' }
    ]
};

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const db = new sqlite3.Database(DATABASE_PATH);
db.run('PRAGMA foreign_keys = ON');
const eventClients = new Set();

function run(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.run(sql, params, function onRun(err) {
            if (err) {
                reject(err);
                return;
            }
            resolve({ id: this.lastID, changes: this.changes });
        });
    });
}

function get(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.get(sql, params, (err, row) => {
            if (err) {
                reject(err);
                return;
            }
            resolve(row);
        });
    });
}

function all(sql, params = []) {
    return new Promise((resolve, reject) => {
        db.all(sql, params, (err, rows) => {
            if (err) {
                reject(err);
                return;
            }
            resolve(rows);
        });
    });
}

function exec(sql) {
    return new Promise((resolve, reject) => {
        db.exec(sql, (err) => {
            if (err) {
                reject(err);
                return;
            }
            resolve();
        });
    });
}

async function initializeDatabase() {
    const usersTable = await get(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'users'"
    );

    let requiresReset = !usersTable;
    if (!requiresReset) {
        const employeeColumns = await all('PRAGMA table_info(employees)');
        const columnNames = employeeColumns.map((column) => column.name);
        requiresReset = !columnNames.includes('userId') || !columnNames.includes('employeeCode');
    }

    if (requiresReset) {
        const schema = fs.readFileSync(SCHEMA_PATH, 'utf8');
        await exec(schema);
    }
}

function createToken(user, employee) {
    return jwt.sign(
        {
            userId: user.id,
            role: user.role,
            employeeId: employee ? employee.id : null,
            email: user.email
        },
        JWT_SECRET,
        { expiresIn: '12h' }
    );
}

async function authenticate(req, res, next) {
    try {
        const raw = req.headers.authorization || '';
        const token = raw.startsWith('Bearer ') ? raw.slice(7) : raw;

        if (!token) {
            res.status(401).json({ message: 'Authentication token is required.' });
            return;
        }

        const decoded = jwt.verify(token, JWT_SECRET);
        const user = await get('SELECT id, email, role FROM users WHERE id = ?', [decoded.userId]);

        if (!user) {
            res.status(401).json({ message: 'User account not found.' });
            return;
        }

        const employee = user.role === 'employee'
            ? await get(
                `SELECT id, userId, employeeCode, name, shift, shiftCount, onLeave
                 FROM employees
                 WHERE userId = ?`,
                [user.id]
            )
            : null;

        req.user = user;
        req.employee = employee;
        next();
    } catch (error) {
        res.status(401).json({ message: 'Invalid or expired token.' });
    }
}

function requireSupervisor(req, res, next) {
    if (req.user.role !== 'supervisor') {
        res.status(403).json({ message: 'Supervisor access is required.' });
        return;
    }
    next();
}

function pushEvent(type, payload) {
    const message = `event: ${type}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of eventClients) {
        client.write(message);
    }
}

function getGovernmentHolidays(year, month) {
    const yearHolidays = GOVERNMENT_HOLIDAYS[year] || [];
    const monthPrefix = `${year}-${String(month).padStart(2, '0')}`;
    return yearHolidays.filter((holiday) => holiday.date.startsWith(monthPrefix));
}

function isGovernmentHoliday(date) {
    const [year, month] = date.split('-').map(Number);
    return getGovernmentHolidays(year, month).some((holiday) => holiday.date === date);
}

async function recalculateShiftCounts() {
    const counts = await all(
        `SELECT e.id, COUNT(s.id) AS shiftCount
         FROM employees e
         LEFT JOIN schedules s ON s.employeeId = e.id
         GROUP BY e.id`
    );

    for (const item of counts) {
        await run('UPDATE employees SET shiftCount = ? WHERE id = ?', [item.shiftCount, item.id]);
    }
}

async function isEmployeeUnavailable(employeeId, date) {
    const approvedLeave = await get(
        `SELECT id FROM leaveRequests
         WHERE employeeId = ? AND date = ? AND status = 'Approved'`,
        [employeeId, date]
    );
    return Boolean(approvedLeave);
}

async function getEmployeeById(employeeId) {
    return get(
        `SELECT e.id, e.userId, e.employeeCode, e.name, e.shift, e.shiftCount, e.onLeave, u.email
         FROM employees e
         JOIN users u ON u.id = e.userId
         WHERE e.id = ?`,
        [employeeId]
    );
}

async function getScheduleRecord(employeeId, date) {
    return get(
        'SELECT id, employeeId, date, shift FROM schedules WHERE employeeId = ? AND date = ?',
        [employeeId, date]
    );
}

async function getSwapCandidates(employeeId, date) {
    const sourceEmployee = await getEmployeeById(employeeId);
    const sourceSchedule = await getScheduleRecord(employeeId, date);

    if (!sourceEmployee || !sourceSchedule) {
        return [];
    }

    const employees = await all(
        `SELECT e.id, e.employeeCode, e.name, e.shift, e.shiftCount, e.onLeave, u.email
         FROM employees e
         JOIN users u ON u.id = e.userId
         WHERE e.id != ?
         ORDER BY e.shiftCount ASC, e.name ASC`,
        [employeeId]
    );

    const eligible = [];
    for (const employee of employees) {
        const targetSchedule = await getScheduleRecord(employee.id, date);
        const approvedLeave = await isEmployeeUnavailable(employee.id, date);
        const hasShiftConflict = Boolean(
            targetSchedule && targetSchedule.shift === sourceSchedule.shift
        );
        const withinWorkloadLimit = employee.shiftCount <= MAX_SHIFT_LIMIT;
        const isAvailable = Boolean(targetSchedule) && targetSchedule.shift !== sourceSchedule.shift;

        if (
            isAvailable &&
            !employee.onLeave &&
            !approvedLeave &&
            !hasShiftConflict &&
            withinWorkloadLimit
        ) {
            eligible.push({
                id: employee.id,
                name: employee.name,
                email: employee.email,
                employeeCode: employee.employeeCode,
                shiftCount: employee.shiftCount,
                assignedShift: targetSchedule.shift
            });
        }
    }

    return eligible;
}

async function buildDashboard(user, employee) {
    const totalEmployeesRow = await get('SELECT COUNT(*) AS total FROM employees');
    const pendingLeaveRow = await get(
        "SELECT COUNT(*) AS total FROM leaveRequests WHERE status = 'Pending'"
    );
    const approvedLeaveRow = await get(
        "SELECT COUNT(*) AS total FROM leaveRequests WHERE status = 'Approved'"
    );
    const upcomingSchedules = await all(
        `SELECT s.date, s.shift, e.name
         FROM schedules s
         JOIN employees e ON e.id = s.employeeId
         WHERE s.date >= date('now')
         ORDER BY s.date ASC, e.name ASC
         LIMIT 8`
    );

    if (user.role === 'supervisor') {
        return {
            role: 'supervisor',
            metrics: {
                totalEmployees: totalEmployeesRow.total,
                pendingLeaveRequests: pendingLeaveRow.total,
                approvedLeaves: approvedLeaveRow.total
            },
            scheduleOverview: upcomingSchedules
        };
    }

    const myShifts = await all(
        `SELECT date, shift
         FROM schedules
         WHERE employeeId = ? AND date >= date('now')
         ORDER BY date ASC
         LIMIT 6`,
        [employee.id]
    );
    const myLeaves = await all(
        `SELECT date, reason, status
         FROM leaveRequests
         WHERE employeeId = ?
         ORDER BY date DESC
         LIMIT 5`,
        [employee.id]
    );

    return {
        role: 'employee',
        employee: {
            id: employee.id,
            name: employee.name,
            employeeCode: employee.employeeCode,
            shiftCount: employee.shiftCount,
            defaultShift: employee.shift
        },
        metrics: {
            assignedShifts: employee.shiftCount,
            pendingLeaveRequests: myLeaves.filter((leave) => leave.status === 'Pending').length,
            approvedLeaves: myLeaves.filter((leave) => leave.status === 'Approved').length
        },
        upcomingShifts: myShifts,
        leaveStatus: myLeaves
    };
}

app.get('/api/events', async (req, res) => {
    try {
        const token = req.query.token;
        if (!token) {
            res.status(401).end();
            return;
        }

        jwt.verify(token, JWT_SECRET);

        res.writeHead(200, {
            'Content-Type': 'text/event-stream',
            'Cache-Control': 'no-cache',
            Connection: 'keep-alive'
        });

        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        eventClients.add(res);

        req.on('close', () => {
            eventClients.delete(res);
        });
    } catch (error) {
        res.status(401).end();
    }
});

app.post('/api/login', async (req, res) => {
    try {
        const identifier = (req.body.username || req.body.email || '').trim().toLowerCase();
        const { password } = req.body;
        if (!identifier || !password) {
            res.status(400).json({ message: 'Username and password are required.' });
            return;
        }

        const user = await get('SELECT * FROM users WHERE email = ?', [identifier]);
        if (!user) {
            res.status(401).json({ message: 'Invalid username or password.' });
            return;
        }

        if (req.body.role && req.body.role !== user.role) {
            res.status(401).json({ message: 'Selected role does not match this account.' });
            return;
        }

        const isValid = bcrypt.compareSync(password, user.password);
        if (!isValid) {
            res.status(401).json({ message: 'Invalid username or password.' });
            return;
        }

        const employee = user.role === 'employee'
            ? await get('SELECT * FROM employees WHERE userId = ?', [user.id])
            : null;

        const token = createToken(user, employee);
        res.json({
            token,
            role: user.role,
            user: {
                id: user.id,
                username: user.email,
                email: user.email,
                role: user.role,
                employeeId: employee ? employee.id : null,
                name: employee ? employee.name : 'Shift Supervisor'
            }
        });
    } catch (error) {
        res.status(500).json({ message: 'Unable to sign in right now.' });
    }
});

app.post('/api/signup', async (req, res) => {
    try {
        const username = (req.body.username || '').trim().toLowerCase();
        const password = (req.body.password || '').trim();
        const role = req.body.role;

        if (!username || !password || !role) {
            res.status(400).json({ message: 'Role, username, and password are required.' });
            return;
        }

        if (!['supervisor', 'employee'].includes(role)) {
            res.status(400).json({ message: 'Invalid role selected.' });
            return;
        }

        if (password.length < 6) {
            res.status(400).json({ message: 'Password must be at least 6 characters long.' });
            return;
        }

        const existingUser = await get('SELECT id FROM users WHERE email = ?', [username]);
        if (existingUser) {
            res.status(400).json({ message: 'Username already exists.' });
            return;
        }

        const hashedPassword = bcrypt.hashSync(password, 10);
        await exec('BEGIN TRANSACTION');
        const userResult = await run(
            'INSERT INTO users (email, password, role) VALUES (?, ?, ?)',
            [username, hashedPassword, role]
        );

        let employee = null;
        if (role === 'employee') {
            const employeeCode = `EMP-${String(100 + userResult.id)}`;
            await run(
                `INSERT INTO employees (userId, employeeCode, name, shift, shiftCount, onLeave)
                 VALUES (?, ?, ?, ?, 0, 0)`,
                [userResult.id, employeeCode, username, 'Morning']
            );
            employee = await get('SELECT * FROM employees WHERE userId = ?', [userResult.id]);
        }

        await exec('COMMIT');

        const user = { id: userResult.id, email: username, role };
        const token = createToken(user, employee);
        pushEvent('employees:updated', { employeeId: employee ? employee.id : null });

        res.status(201).json({
            token,
            role,
            user: {
                id: user.id,
                username,
                email: username,
                role,
                employeeId: employee ? employee.id : null,
                name: employee ? employee.name : username
            }
        });
    } catch (error) {
        try {
            await exec('ROLLBACK');
        } catch (rollbackError) {
            // Ignore rollback failures caused by missing active transactions.
        }
        res.status(500).json({ message: 'Unable to create account right now.' });
    }
});

app.get('/api/me', authenticate, async (req, res) => {
    const payload = {
        id: req.user.id,
        username: req.user.email,
        email: req.user.email,
        role: req.user.role,
        employee: req.employee
            ? {
                id: req.employee.id,
                employeeCode: req.employee.employeeCode,
                name: req.employee.name,
                shift: req.employee.shift,
                shiftCount: req.employee.shiftCount,
                onLeave: Boolean(req.employee.onLeave)
            }
            : null
    };

    res.json(payload);
});

app.get('/api/dashboard', authenticate, async (req, res) => {
    try {
        const dashboard = await buildDashboard(req.user, req.employee);
        res.json(dashboard);
    } catch (error) {
        res.status(500).json({ message: 'Unable to load dashboard data.' });
    }
});

app.get('/api/employees', authenticate, async (req, res) => {
    try {
        const employees = await all(
            `SELECT e.id, e.employeeCode, e.name, e.shift, e.shiftCount, e.onLeave, u.email
             FROM employees e
             JOIN users u ON u.id = e.userId
             ORDER BY e.name ASC`
        );
        res.json(employees.map((employee) => ({
            ...employee,
            onLeave: Boolean(employee.onLeave)
        })));
    } catch (error) {
        res.status(500).json({ message: 'Unable to load employees.' });
    }
});

app.post('/api/employees', authenticate, requireSupervisor, async (req, res) => {
    try {
        const { employeeCode, name, shift, email, password } = req.body;

        if (!employeeCode || !name || !shift || !email || !password) {
            res.status(400).json({ message: 'Employee ID, name, shift, email, and password are required.' });
            return;
        }

        if (!SHIFTS.includes(shift)) {
            res.status(400).json({ message: 'Invalid shift selected.' });
            return;
        }

        const hashedPassword = bcrypt.hashSync(password, 10);
        await exec('BEGIN TRANSACTION');
        await run(
            'INSERT INTO users (email, password, role) VALUES (?, ?, ?)',
            [email.trim().toLowerCase(), hashedPassword, 'employee']
        );
        const user = await get('SELECT id FROM users WHERE email = ?', [email.trim().toLowerCase()]);
        const result = await run(
            `INSERT INTO employees (userId, employeeCode, name, shift, shiftCount, onLeave)
             VALUES (?, ?, ?, ?, 0, 0)`,
            [user.id, employeeCode.trim(), name.trim(), shift]
        );
        await exec('COMMIT');

        pushEvent('employees:updated', { employeeId: result.id });
        res.status(201).json({ message: 'Employee created successfully.' });
    } catch (error) {
        try {
            await exec('ROLLBACK');
        } catch (rollbackError) {
            // Ignore rollback failures caused by missing active transactions.
        }
        res.status(400).json({ message: error.message.includes('UNIQUE')
            ? 'Employee ID or email already exists.'
            : 'Unable to add employee.' });
    }
});

app.put('/api/employees/:id', authenticate, requireSupervisor, async (req, res) => {
    try {
        const employeeId = Number(req.params.id);
        const employee = await getEmployeeById(employeeId);

        if (!employee) {
            res.status(404).json({ message: 'Employee not found.' });
            return;
        }

        const name = (req.body.name || employee.name).trim();
        const shift = req.body.shift || employee.shift;
        const onLeave = req.body.onLeave !== undefined ? Number(Boolean(req.body.onLeave)) : employee.onLeave;

        if (!SHIFTS.includes(shift)) {
            res.status(400).json({ message: 'Invalid shift selected.' });
            return;
        }

        await run(
            'UPDATE employees SET name = ?, shift = ?, onLeave = ? WHERE id = ?',
            [name, shift, onLeave, employeeId]
        );

        pushEvent('employees:updated', { employeeId });
        res.json({ message: 'Employee updated successfully.' });
    } catch (error) {
        res.status(500).json({ message: 'Unable to update employee.' });
    }
});

app.delete('/api/employees/:id', authenticate, requireSupervisor, async (req, res) => {
    try {
        const employeeId = Number(req.params.id);
        const employee = await getEmployeeById(employeeId);

        if (!employee) {
            res.status(404).json({ message: 'Employee not found.' });
            return;
        }

        await run('DELETE FROM users WHERE id = ?', [employee.userId]);
        pushEvent('employees:updated', { employeeId });
        res.json({ message: 'Employee deleted successfully.' });
    } catch (error) {
        res.status(500).json({ message: 'Unable to delete employee.' });
    }
});

app.post('/api/schedule/generate', authenticate, requireSupervisor, async (req, res) => {
    try {
        const month = Number(req.body.month);
        const year = Number(req.body.year);

        if (!month || !year || month < 1 || month > 12) {
            res.status(400).json({ message: 'A valid month and year are required.' });
            return;
        }

        const monthKey = `${year}-${String(month).padStart(2, '0')}`;
        const daysInMonth = new Date(year, month, 0).getDate();
        const employees = await all(
            `SELECT id, name, shiftCount, onLeave
             FROM employees
             ORDER BY shiftCount ASC, name ASC`
        );
        const holidayDates = new Set(
            getGovernmentHolidays(year, month).map((holiday) => holiday.date)
        );
        const assignedWorkingDays = new Map(employees.map((employee) => [employee.id, 0]));

        await run("DELETE FROM schedules WHERE substr(date, 1, 7) = ?", [monthKey]);

        const generated = [];
        for (let day = 1; day <= daysInMonth; day += 1) {
            const weekNumber = Math.floor((day - 1) / 7);
            const date = `${monthKey}-${String(day).padStart(2, '0')}`;

            if (holidayDates.has(date)) {
                continue;
            }

            for (let index = 0; index < employees.length; index += 1) {
                const employee = employees[index];
                if (employee.onLeave) {
                    continue;
                }

                if ((assignedWorkingDays.get(employee.id) || 0) >= MAX_WORKING_DAYS_PER_MONTH) {
                    continue;
                }

                const approvedLeave = await isEmployeeUnavailable(employee.id, date);
                if (approvedLeave) {
                    continue;
                }

                const shift = SHIFTS[(index + weekNumber) % SHIFTS.length];
                await run(
                    'INSERT INTO schedules (employeeId, date, shift) VALUES (?, ?, ?)',
                    [employee.id, date, shift]
                );
                assignedWorkingDays.set(employee.id, (assignedWorkingDays.get(employee.id) || 0) + 1);
                generated.push({ employeeId: employee.id, date, shift });
            }
        }

        await recalculateShiftCounts();
        pushEvent('schedule:updated', { month, year });
        res.json({
            message: `Schedule generated for ${monthKey} with ${MAX_WORKING_DAYS_PER_MONTH} working days and government holidays excluded.`,
            totalAssignments: generated.length,
            workingDaysTarget: MAX_WORKING_DAYS_PER_MONTH,
            holidays: getGovernmentHolidays(year, month)
        });
    } catch (error) {
        res.status(500).json({ message: 'Unable to generate schedule.' });
    }
});

app.get('/api/schedule', authenticate, async (req, res) => {
    try {
        const month = Number(req.query.month);
        const year = Number(req.query.year);

        if (!month || !year) {
            res.status(400).json({ message: 'Month and year are required.' });
            return;
        }

        const monthKey = `${year}-${String(month).padStart(2, '0')}`;
        const params = [`${monthKey}%`];
        let sql = `
            SELECT s.id, s.employeeId, s.date, s.shift, e.name, e.employeeCode
            FROM schedules s
            JOIN employees e ON e.id = s.employeeId
            WHERE s.date LIKE ?
        `;

        if (req.user.role === 'employee') {
            sql += ' AND s.employeeId = ?';
            params.push(req.employee.id);
        }

        sql += ' ORDER BY s.date ASC, e.name ASC';

        const schedules = await all(sql, params);
        res.json({
            assignments: schedules,
            holidays: getGovernmentHolidays(year, month),
            workingDaysTarget: MAX_WORKING_DAYS_PER_MONTH
        });
    } catch (error) {
        res.status(500).json({ message: 'Unable to load schedule.' });
    }
});

app.post('/api/leave', authenticate, async (req, res) => {
    try {
        if (req.user.role !== 'employee' || !req.employee) {
            res.status(403).json({ message: 'Only employees can apply for leave.' });
            return;
        }

        const { date, reason } = req.body;
        if (!date || !reason) {
            res.status(400).json({ message: 'Leave date and reason are required.' });
            return;
        }

        const existing = await get(
            'SELECT id FROM leaveRequests WHERE employeeId = ? AND date = ?',
            [req.employee.id, date]
        );

        if (existing) {
            res.status(400).json({ message: 'A leave request already exists for this date.' });
            return;
        }

        await run(
            'INSERT INTO leaveRequests (employeeId, date, reason, status) VALUES (?, ?, ?, ?)',
            [req.employee.id, date, reason.trim(), 'Pending']
        );

        pushEvent('leave:updated', { employeeId: req.employee.id });
        res.status(201).json({ message: 'Leave request submitted successfully.' });
    } catch (error) {
        res.status(500).json({ message: 'Unable to submit leave request.' });
    }
});

app.get('/api/leave', authenticate, async (req, res) => {
    try {
        let leaves;
        if (req.user.role === 'supervisor') {
            leaves = await all(
                `SELECT lr.id, lr.employeeId, lr.date, lr.reason, lr.status, lr.createdAt, e.name, e.employeeCode
                 FROM leaveRequests lr
                 JOIN employees e ON e.id = lr.employeeId
                 ORDER BY CASE lr.status
                     WHEN 'Pending' THEN 1
                     WHEN 'Approved' THEN 2
                     ELSE 3
                 END, lr.date ASC`
            );
        } else {
            leaves = await all(
                `SELECT id, employeeId, date, reason, status, createdAt
                 FROM leaveRequests
                 WHERE employeeId = ?
                 ORDER BY date DESC`,
                [req.employee.id]
            );
        }

        res.json(leaves);
    } catch (error) {
        res.status(500).json({ message: 'Unable to load leave requests.' });
    }
});

app.put('/api/leave/:id', authenticate, requireSupervisor, async (req, res) => {
    try {
        const leaveId = Number(req.params.id);
        const { status } = req.body;

        if (!['Approved', 'Rejected'].includes(status)) {
            res.status(400).json({ message: 'Invalid leave status.' });
            return;
        }

        const leave = await get('SELECT * FROM leaveRequests WHERE id = ?', [leaveId]);
        if (!leave) {
            res.status(404).json({ message: 'Leave request not found.' });
            return;
        }

        await run('UPDATE leaveRequests SET status = ? WHERE id = ?', [status, leaveId]);

        if (status === 'Approved') {
            await run('DELETE FROM schedules WHERE employeeId = ? AND date = ?', [
                leave.employeeId,
                leave.date
            ]);
            await recalculateShiftCounts();
        }

        pushEvent('leave:updated', { leaveId, status });
        pushEvent('schedule:updated', { date: leave.date });
        res.json({ message: `Leave request ${status.toLowerCase()}.` });
    } catch (error) {
        res.status(500).json({ message: 'Unable to update leave request.' });
    }
});

app.get('/api/swap/options', authenticate, async (req, res) => {
    try {
        if (req.user.role !== 'employee' || !req.employee) {
            res.status(403).json({ message: 'Only employees can request shift swaps.' });
            return;
        }

        const { date } = req.query;
        if (!date) {
            res.status(400).json({ message: 'Swap date is required.' });
            return;
        }

        const sourceSchedule = await getScheduleRecord(req.employee.id, date);
        if (!sourceSchedule) {
            res.json({ assignedShift: null, candidates: [] });
            return;
        }

        const candidates = await getSwapCandidates(req.employee.id, date);
        res.json({
            assignedShift: sourceSchedule.shift,
            candidates
        });
    } catch (error) {
        res.status(500).json({ message: 'Unable to load swap candidates.' });
    }
});

app.post('/api/swap', authenticate, async (req, res) => {
    try {
        if (req.user.role !== 'employee' || !req.employee) {
            res.status(403).json({ message: 'Only employees can swap shifts.' });
            return;
        }

        const { date, employee2Id } = req.body;
        if (!date || !employee2Id) {
            res.status(400).json({ message: 'Swap date and selected employee are required.' });
            return;
        }

        const employee1 = await getEmployeeById(req.employee.id);
        const employee2 = await getEmployeeById(Number(employee2Id));
        const employee1Schedule = await getScheduleRecord(employee1.id, date);
        const employee2Schedule = await getScheduleRecord(Number(employee2Id), date);

        if (!employee1Schedule || !employee2Schedule || !employee2) {
            res.status(400).json({ message: 'Swap not allowed.' });
            return;
        }

        const hasShiftConflict = employee2Schedule.shift === employee1Schedule.shift;
        const employee2OnApprovedLeave = await isEmployeeUnavailable(employee2.id, date);
        const isAvailable = Boolean(employee2Schedule) && employee2Schedule.shift !== employee1Schedule.shift;

        if (
            !isAvailable ||
            employee2.onLeave ||
            employee2OnApprovedLeave ||
            employee2.id === employee1.id ||
            hasShiftConflict ||
            employee2.shiftCount > MAX_SHIFT_LIMIT
        ) {
            res.status(400).json({ message: 'Swap not allowed.' });
            return;
        }

        await exec('BEGIN TRANSACTION');
        await run('UPDATE schedules SET shift = ? WHERE id = ?', [
            employee2Schedule.shift,
            employee1Schedule.id
        ]);
        await run('UPDATE schedules SET shift = ? WHERE id = ?', [
            employee1Schedule.shift,
            employee2Schedule.id
        ]);
        await run(
            `INSERT INTO swapRequests (employee1Id, employee2Id, date, employee1OldShift, employee2OldShift)
             VALUES (?, ?, ?, ?, ?)`,
            [
                employee1.id,
                employee2.id,
                date,
                employee1Schedule.shift,
                employee2Schedule.shift
            ]
        );
        await exec('COMMIT');

        await recalculateShiftCounts();
        pushEvent('swap:completed', { employee1Id: employee1.id, employee2Id: employee2.id, date });
        pushEvent('schedule:updated', { date });

        res.json({
            message: `Shift swapped successfully with ${employee2.name}.`,
            swapped: {
                myNewShift: employee2Schedule.shift,
                theirNewShift: employee1Schedule.shift
            }
        });
    } catch (error) {
        try {
            await exec('ROLLBACK');
        } catch (rollbackError) {
            // Ignore rollback failures caused by missing active transactions.
        }
        res.status(500).json({ message: 'Unable to complete shift swap.' });
    }
});

app.get('*', (req, res) => {
    res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

initializeDatabase()
    .then(async () => {
        await recalculateShiftCounts();
        app.listen(PORT, () => {
            console.log(`SmartShift Pro running at http://localhost:${PORT}`);
        });
    })
    .catch((error) => {
        console.error('Failed to initialize application:', error);
        process.exit(1);
    });
