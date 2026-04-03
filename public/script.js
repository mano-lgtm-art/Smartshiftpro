const state = {
    token: localStorage.getItem('token') || '',
    role: localStorage.getItem('role') || '',
    user: JSON.parse(localStorage.getItem('user') || 'null'),
    activeSection: 'dashboard',
    selectedMonth: new Date().getMonth() + 1,
    selectedYear: new Date().getFullYear(),
    dashboard: null,
    employees: [],
    schedule: [],
    holidays: [],
    workingDaysTarget: 26,
    leaveRequests: [],
    swapOptions: { assignedShift: null, candidates: [] },
    eventSource: null
};

const elements = {
    authView: document.getElementById('auth-view'),
    appView: document.getElementById('app-view'),
    tabLogin: document.getElementById('tab-login'),
    tabSignup: document.getElementById('tab-signup'),
    loginForm: document.getElementById('login-form'),
    signupForm: document.getElementById('signup-form'),
    loginRole: document.getElementById('login-role'),
    signupRole: document.getElementById('signup-role'),
    loginUsername: document.getElementById('login-username'),
    loginPassword: document.getElementById('login-password'),
    signupUsername: document.getElementById('signup-username'),
    signupPassword: document.getElementById('signup-password'),
    userName: document.getElementById('user-name'),
    userRole: document.getElementById('user-role'),
    sectionTitle: document.getElementById('section-title'),
    sectionEyebrow: document.getElementById('section-eyebrow'),
    dashboard: document.getElementById('dashboard-section'),
    employees: document.getElementById('employees-section'),
    schedule: document.getElementById('schedule-section'),
    leave: document.getElementById('leave-section'),
    swap: document.getElementById('swap-section'),
    toast: document.getElementById('toast'),
    logoutBtn: document.getElementById('logout-btn'),
    navLinks: Array.from(document.querySelectorAll('.nav-link')),
    supervisorOnly: Array.from(document.querySelectorAll('.supervisor-only')),
    employeeOnly: Array.from(document.querySelectorAll('.employee-only'))
};

function formatDate(dateString) {
    return new Date(`${dateString}T00:00:00`).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric'
    });
}

function statusClass(status) {
    const normalized = String(status || '').toLowerCase();
    if (normalized === 'pending') return 'status-pending';
    if (normalized === 'approved' || normalized === 'success') return 'status-approved';
    if (normalized === 'rejected' || normalized === 'danger') return 'status-rejected';
    return 'status-neutral';
}

function shiftClass(shift) {
    return `shift-${String(shift || '').toLowerCase()}`;
}

function showToast(message, type = 'neutral') {
    elements.toast.textContent = message;
    elements.toast.className = `toast visible ${statusClass(type)}`;
    window.clearTimeout(showToast.timeoutId);
    showToast.timeoutId = window.setTimeout(() => {
        elements.toast.className = 'toast hidden';
    }, 3200);
}

async function api(path, options = {}) {
    const config = {
        method: options.method || 'GET',
        headers: {
            'Content-Type': 'application/json',
            ...(options.headers || {})
        }
    };

    if (state.token) {
        config.headers.Authorization = `Bearer ${state.token}`;
    }

    if (options.body !== undefined) {
        config.body = JSON.stringify(options.body);
    }

    const response = await fetch(path, config);
    const contentType = response.headers.get('content-type') || '';
    const payload = contentType.includes('application/json')
        ? await response.json()
        : await response.text();

    if (!response.ok) {
        throw new Error(payload.message || payload || 'Request failed');
    }

    return payload;
}

function setSession(session) {
    state.token = session.token;
    state.role = session.role;
    state.user = session.user;
    localStorage.setItem('token', state.token);
    localStorage.setItem('role', state.role);
    localStorage.setItem('user', JSON.stringify(state.user));
}

function clearSession() {
    state.token = '';
    state.role = '';
    state.user = null;
    localStorage.removeItem('token');
    localStorage.removeItem('role');
    localStorage.removeItem('user');

    if (state.eventSource) {
        state.eventSource.close();
        state.eventSource = null;
    }
}

function updateLayoutForRole() {
    const isSupervisor = state.role === 'supervisor';
    elements.supervisorOnly.forEach((item) => item.classList.toggle('hidden', !isSupervisor));
    elements.employeeOnly.forEach((item) => item.classList.toggle('hidden', isSupervisor));
    elements.userName.textContent = state.user?.name || state.user?.email || 'Workspace User';
    elements.userRole.textContent = isSupervisor ? 'Supervisor Access' : 'Employee Access';
}

function showApp() {
    elements.authView.classList.add('hidden');
    elements.appView.classList.remove('hidden');
    updateLayoutForRole();
}

function showLogin() {
    elements.authView.classList.remove('hidden');
    elements.appView.classList.add('hidden');
    setAuthMode('login');
}

function setAuthMode(mode) {
    const isLogin = mode === 'login';
    elements.tabLogin.classList.toggle('active', isLogin);
    elements.tabSignup.classList.toggle('active', !isLogin);
    elements.loginForm.classList.toggle('hidden', !isLogin);
    elements.signupForm.classList.toggle('hidden', isLogin);
}

function setActiveSection(section) {
    state.activeSection = section;

    const titles = {
        dashboard: ['Operations Snapshot', 'Dashboard'],
        employees: ['Workforce Directory', 'Employees'],
        schedule: ['Monthly Planning', 'Schedule'],
        leave: ['Time-Off Workflow', 'Leave'],
        swap: ['Instant Shift Exchange', 'Swap']
    };

    elements.navLinks.forEach((button) => {
        button.classList.toggle('active', button.dataset.section === section);
    });

    document.querySelectorAll('.section-view').forEach((view) => {
        view.classList.toggle('active', view.id === `${section}-section`);
    });

    elements.sectionEyebrow.textContent = titles[section][0];
    elements.sectionTitle.textContent = titles[section][1];
}

function renderEmptyState(title, message) {
    return `
        <div class="empty-state">
            <h3>${title}</h3>
            <p>${message}</p>
        </div>
    `;
}

function renderDashboard() {
    if (!state.dashboard) {
        elements.dashboard.innerHTML = renderEmptyState('Loading dashboard', 'Pulling the latest operations snapshot.');
        return;
    }

    if (state.role === 'supervisor') {
        const overview = state.dashboard.scheduleOverview.length
            ? state.dashboard.scheduleOverview.map((item) => `
                <article class="timeline-item">
                    <h4>${item.name}</h4>
                    <p>${formatDate(item.date)} • ${item.shift}</p>
                </article>
            `).join('')
            : renderEmptyState('No schedule yet', 'Generate a monthly schedule to see upcoming assignments.');

        elements.dashboard.innerHTML = `
            <div class="grid-3">
                <article class="metric-card">
                    <h3>Total Employees</h3>
                    <p class="metric-value">${state.dashboard.metrics.totalEmployees}</p>
                    <p class="metric-subtitle">Active workforce currently registered.</p>
                </article>
                <article class="metric-card">
                    <h3>Pending Leaves</h3>
                    <p class="metric-value">${state.dashboard.metrics.pendingLeaveRequests}</p>
                    <p class="metric-subtitle">Requests waiting for supervisor review.</p>
                </article>
                <article class="metric-card">
                    <h3>Approved Leaves</h3>
                    <p class="metric-value">${state.dashboard.metrics.approvedLeaves}</p>
                    <p class="metric-subtitle">Approved time-off entries in the system.</p>
                </article>
            </div>
            <div class="grid-2">
                <section class="panel-card">
                    <div class="section-header">
                        <div>
                            <h3>Schedule Overview</h3>
                            <p class="metric-subtitle">Upcoming assignments across the team.</p>
                        </div>
                    </div>
                    <div class="timeline-list">${overview}</div>
                </section>
                <section class="panel-card">
                    <h3>Supervisor Control Center</h3>
                    <p class="metric-subtitle">Use employee, leave, and schedule modules to keep staffing balanced and conflicts under control.</p>
                    <div class="feature-list">
                        <span class="feature-chip">Auto rotation by week</span>
                        <span class="feature-chip">Leave-aware generation</span>
                        <span class="feature-chip">Real-time interface sync</span>
                    </div>
                </section>
            </div>
        `;
        return;
    }

    const upcomingShifts = state.dashboard.upcomingShifts.length
        ? state.dashboard.upcomingShifts.map((item) => `
            <article class="timeline-item">
                <h4>${formatDate(item.date)}</h4>
                <p>${item.shift} shift</p>
            </article>
        `).join('')
        : renderEmptyState('No assigned shifts', 'Your upcoming shift plan will appear here after scheduling.');

    const leaveStatus = state.dashboard.leaveStatus.length
        ? state.dashboard.leaveStatus.map((item) => `
            <article class="timeline-item">
                <div class="section-header">
                    <h4>${formatDate(item.date)}</h4>
                    <span class="status-pill ${statusClass(item.status)}">${item.status}</span>
                </div>
                <p>${item.reason}</p>
            </article>
        `).join('')
        : renderEmptyState('No leave requests', 'You can submit a leave request from the leave section.');

    elements.dashboard.innerHTML = `
        <div class="grid-3">
            <article class="metric-card">
                <h3>Assigned Shifts</h3>
                <p class="metric-value">${state.dashboard.metrics.assignedShifts}</p>
                <p class="metric-subtitle">Current monthly workload count.</p>
            </article>
            <article class="metric-card">
                <h3>Pending Leaves</h3>
                <p class="metric-value">${state.dashboard.metrics.pendingLeaveRequests}</p>
                <p class="metric-subtitle">Requests awaiting supervisor action.</p>
            </article>
            <article class="metric-card">
                <h3>Approved Leaves</h3>
                <p class="metric-value">${state.dashboard.metrics.approvedLeaves}</p>
                <p class="metric-subtitle">Time-off dates already approved.</p>
            </article>
        </div>
        <div class="grid-2">
            <section class="panel-card">
                <h3>My Upcoming Shifts</h3>
                <div class="timeline-list">${upcomingShifts}</div>
            </section>
            <section class="panel-card">
                <h3>Leave Status</h3>
                <div class="timeline-list">${leaveStatus}</div>
            </section>
        </div>
    `;
}

function renderEmployees() {
    if (state.role !== 'supervisor') {
        elements.employees.innerHTML = renderEmptyState('Restricted area', 'Employee management is available only to supervisors.');
        return;
    }

    const rows = state.employees.length
        ? state.employees.map((employee) => `
            <tr>
                <td>${employee.employeeCode}</td>
                <td>${employee.name}</td>
                <td>${employee.email}</td>
                <td>${employee.shift}</td>
                <td>${employee.shiftCount}</td>
                <td><span class="status-pill ${employee.onLeave ? 'status-rejected' : 'status-approved'}">${employee.onLeave ? 'On Leave' : 'Active'}</span></td>
                <td>
                    <div class="table-actions">
                        <button class="mini-btn secondary-btn" data-action="toggle-leave" data-id="${employee.id}" data-onleave="${employee.onLeave}">
                            ${employee.onLeave ? 'Mark Active' : 'Mark Leave'}
                        </button>
                        <button class="mini-btn danger-btn" data-action="delete-employee" data-id="${employee.id}">Delete</button>
                    </div>
                </td>
            </tr>
        `).join('')
        : '';

    elements.employees.innerHTML = `
        <section class="panel-card">
            <div class="section-header">
                <div>
                    <h3>Add Employee</h3>
                    <p class="metric-subtitle">Create a new employee profile with login credentials and default shift preference.</p>
                </div>
            </div>
            <form id="employee-form" class="form-grid">
                <label>
                    <span>Employee ID</span>
                    <input type="text" name="employeeCode" placeholder="EMP-104" required>
                </label>
                <label>
                    <span>Name</span>
                    <input type="text" name="name" placeholder="Jordan Lee" required>
                </label>
                <label>
                    <span>Email</span>
                    <input type="email" name="email" placeholder="jordan@smartshiftpro.com" required>
                </label>
                <label>
                    <span>Password</span>
                    <input type="password" name="password" placeholder="Create initial password" required>
                </label>
                <label>
                    <span>Default Shift</span>
                    <select name="shift">
                        <option>Morning</option>
                        <option>Afternoon</option>
                        <option>Night</option>
                    </select>
                </label>
                <div class="full-width inline-actions">
                    <button type="submit" class="primary-btn">Create Employee</button>
                </div>
            </form>
        </section>
        <section class="table-card">
            <div class="section-header">
                <div>
                    <h3>Employee Directory</h3>
                    <p class="metric-subtitle">Track shift load, leave flags, and user accounts in one place.</p>
                </div>
                <span class="tag">${state.employees.length} employees</span>
            </div>
            <div class="table-wrap">
                ${state.employees.length ? `
                    <table>
                        <thead>
                            <tr>
                                <th>ID</th>
                                <th>Name</th>
                                <th>Email</th>
                                <th>Shift</th>
                                <th>Shift Count</th>
                                <th>Status</th>
                                <th>Actions</th>
                            </tr>
                        </thead>
                        <tbody>${rows}</tbody>
                    </table>
                ` : renderEmptyState('No employees found', 'Add the first employee record to start building schedules.')}
            </div>
        </section>
    `;

    const employeeForm = document.getElementById('employee-form');
    employeeForm?.addEventListener('submit', handleEmployeeSubmit);

    elements.employees.querySelectorAll('[data-action="toggle-leave"]').forEach((button) => {
        button.addEventListener('click', async () => {
            const id = Number(button.dataset.id);
            const onLeave = button.dataset.onleave === 'true';
            try {
                await api(`/api/employees/${id}`, {
                    method: 'PUT',
                    body: { onLeave: !onLeave }
                });
                showToast('Employee leave flag updated.', 'success');
                await loadEmployees();
            } catch (error) {
                showToast(error.message, 'danger');
            }
        });
    });

    elements.employees.querySelectorAll('[data-action="delete-employee"]').forEach((button) => {
        button.addEventListener('click', async () => {
            const id = Number(button.dataset.id);
            try {
                await api(`/api/employees/${id}`, { method: 'DELETE' });
                showToast('Employee deleted successfully.', 'success');
                await loadEmployees();
            } catch (error) {
                showToast(error.message, 'danger');
            }
        });
    });
}

function renderSchedule() {
    const grouped = new Map();
    state.schedule.forEach((item) => {
        if (!grouped.has(item.date)) grouped.set(item.date, []);
        grouped.get(item.date).push(item);
    });
    state.holidays.forEach((holiday) => {
        if (!grouped.has(holiday.date)) grouped.set(holiday.date, []);
    });

    const cards = grouped.size
        ? Array.from(grouped.entries())
            .sort(([leftDate], [rightDate]) => leftDate.localeCompare(rightDate))
            .map(([date, items]) => {
                const holiday = state.holidays.find((item) => item.date === date);
                return `
            <article class="calendar-card">
                <div class="section-header">
                    <h4>${formatDate(date)}</h4>
                    <span class="tag">${holiday ? 'Holiday' : `${items.length} shifts`}</span>
                </div>
                ${holiday ? `<div class="holiday-badge">${holiday.name}</div>` : ''}
                ${items.map((item) => `
                    <div class="shift-badge ${shiftClass(item.shift)}">
                        <strong>${item.shift}</strong> • ${item.name}
                    </div>
                `).join('')}
            </article>
        `;
            }).join('')
        : '';

    elements.schedule.innerHTML = `
        <section class="panel-card">
            <div class="section-header">
                <div>
                    <h3>${state.role === 'supervisor' ? 'Generate Monthly Schedule' : 'Monthly Schedule View'}</h3>
                    <p class="metric-subtitle">Rotation rule: <code>(index + weekNumber) % 3</code> across Morning, Afternoon, and Night shifts, capped at ${state.workingDaysTarget} working days per employee.</p>
                </div>
            </div>
            <form id="schedule-form" class="form-grid">
                <label>
                    <span>Month</span>
                    <select name="month">
                        ${Array.from({ length: 12 }, (_, index) => index + 1).map((month) => `
                            <option value="${month}" ${month === state.selectedMonth ? 'selected' : ''}>${month}</option>
                        `).join('')}
                    </select>
                </label>
                <label>
                    <span>Year</span>
                    <input type="number" name="year" min="2024" max="2100" value="${state.selectedYear}" required>
                </label>
                <div class="full-width inline-actions">
                    <button type="submit" class="primary-btn">${state.role === 'supervisor' ? 'Generate and Load' : 'Load Schedule'}</button>
                    ${state.role === 'supervisor' ? '<button type="button" id="load-schedule-btn" class="secondary-btn">Load Existing</button>' : ''}
                </div>
            </form>
        </section>
        <section class="panel-card">
            <div class="section-header">
                <div>
                    <h3>${new Date(state.selectedYear, state.selectedMonth - 1).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h3>
                    <p class="metric-subtitle">${state.role === 'supervisor' ? 'Full team calendar view with government holidays highlighted.' : 'Your assigned shifts for the selected month with government holidays highlighted.'}</p>
                </div>
                <span class="tag">${state.schedule.length} assignments • ${state.holidays.length} holidays</span>
            </div>
            <div class="calendar-grid">
                ${grouped.size ? cards : renderEmptyState('No schedule found', 'Generate or load a schedule for the selected month to populate the calendar.')}
            </div>
        </section>
    `;

    const scheduleForm = document.getElementById('schedule-form');
    scheduleForm?.addEventListener('submit', handleScheduleSubmit);
    document.getElementById('load-schedule-btn')?.addEventListener('click', async () => {
        const formData = new FormData(scheduleForm);
        state.selectedMonth = Number(formData.get('month'));
        state.selectedYear = Number(formData.get('year'));
        await loadSchedule();
    });
}

function renderLeave() {
    const list = state.leaveRequests.length
        ? state.leaveRequests.map((leave) => `
            <article class="timeline-item">
                <div class="section-header">
                    <div>
                        <h4>${formatDate(leave.date)}</h4>
                        <p>${state.role === 'supervisor' ? `${leave.name} • ${leave.employeeCode}` : leave.reason}</p>
                    </div>
                    <span class="status-pill ${statusClass(leave.status)}">${leave.status}</span>
                </div>
                <p>${leave.reason}</p>
                ${state.role === 'supervisor' && leave.status === 'Pending' ? `
                    <div class="card-actions">
                        <button class="mini-btn primary-btn" data-action="leave-status" data-id="${leave.id}" data-status="Approved">Approve</button>
                        <button class="mini-btn danger-btn" data-action="leave-status" data-id="${leave.id}" data-status="Rejected">Reject</button>
                    </div>
                ` : ''}
            </article>
        `).join('')
        : '';

    elements.leave.innerHTML = `
        ${state.role === 'employee' ? `
            <section class="panel-card">
                <div class="section-header">
                    <div>
                        <h3>Apply for Leave</h3>
                        <p class="metric-subtitle">Submit a date and reason for supervisor review.</p>
                    </div>
                </div>
                <form id="leave-form" class="form-grid">
                    <label>
                        <span>Leave Date</span>
                        <input type="date" name="date" required>
                    </label>
                    <label>
                        <span>Reason</span>
                        <input type="text" name="reason" placeholder="Medical appointment" required>
                    </label>
                    <div class="full-width inline-actions">
                        <button type="submit" class="primary-btn">Submit Leave Request</button>
                    </div>
                </form>
            </section>
        ` : ''}
        <section class="panel-card">
            <div class="section-header">
                <div>
                    <h3>${state.role === 'supervisor' ? 'All Leave Requests' : 'My Leave Requests'}</h3>
                    <p class="metric-subtitle">${state.role === 'supervisor' ? 'Review and resolve requests from employees.' : 'Track your leave approvals and rejections.'}</p>
                </div>
                <span class="tag">${state.leaveRequests.length} requests</span>
            </div>
            <div class="list-grid">
                ${state.leaveRequests.length ? list : renderEmptyState('No leave requests', 'There are no leave requests for the selected user role yet.')}
            </div>
        </section>
    `;

    document.getElementById('leave-form')?.addEventListener('submit', handleLeaveSubmit);
    elements.leave.querySelectorAll('[data-action="leave-status"]').forEach((button) => {
        button.addEventListener('click', async () => {
            try {
                await api(`/api/leave/${button.dataset.id}`, {
                    method: 'PUT',
                    body: { status: button.dataset.status }
                });
                showToast(`Leave request ${button.dataset.status.toLowerCase()}.`, 'success');
                await loadLeaveRequests();
                await loadDashboard();
                await loadSchedule();
            } catch (error) {
                showToast(error.message, 'danger');
            }
        });
    });
}

function renderSwap() {
    if (state.role !== 'employee') {
        elements.swap.innerHTML = renderEmptyState('Restricted area', 'Shift swap is available only to employee accounts.');
        return;
    }

    const options = state.swapOptions.candidates.length
        ? state.swapOptions.candidates.map((candidate) => `
            <option value="${candidate.id}">
                ${candidate.name} • ${candidate.assignedShift} • Load ${candidate.shiftCount}
            </option>
        `).join('')
        : '';

    elements.swap.innerHTML = `
        <section class="panel-card">
            <div class="section-header">
                <div>
                    <h3>Automatic Shift Swap</h3>
                    <p class="metric-subtitle">Choose one of your assigned dates and the system will filter valid swap partners instantly.</p>
                </div>
            </div>
            <form id="swap-lookup-form" class="form-grid">
                <label>
                    <span>Assigned Shift Date</span>
                    <input type="date" name="date" required>
                </label>
                <div class="full-width inline-actions">
                    <button type="submit" class="secondary-btn">Find Available Employees</button>
                </div>
            </form>
            <div class="panel-card">
                <h3>Your Selected Shift</h3>
                <p class="metric-subtitle">${state.swapOptions.assignedShift ? `Assigned shift: ${state.swapOptions.assignedShift}` : 'Select a date to inspect your assigned shift and eligible swap partners.'}</p>
            </div>
            <form id="swap-form" class="form-grid">
                <label>
                    <span>Eligible Employee</span>
                    <select name="employee2Id" ${state.swapOptions.candidates.length ? '' : 'disabled'}>
                        ${state.swapOptions.candidates.length ? options : '<option>No eligible employees available</option>'}
                    </select>
                </label>
                <input type="hidden" name="date" value="">
                <div class="full-width inline-actions">
                    <button type="submit" class="primary-btn" ${state.swapOptions.candidates.length ? '' : 'disabled'}>Swap Instantly</button>
                </div>
            </form>
        </section>
        <section class="panel-card">
            <h3>Eligibility Rules</h3>
            <div class="feature-list">
                <span class="feature-chip">Not the same employee</span>
                <span class="feature-chip">No approved leave on that date</span>
                <span class="feature-chip">Different assigned shift on the same date</span>
                <span class="feature-chip">Within workload limit</span>
                <span class="feature-chip">No shift conflict</span>
            </div>
        </section>
    `;

    document.getElementById('swap-lookup-form')?.addEventListener('submit', handleSwapLookup);
    const swapForm = document.getElementById('swap-form');
    if (swapForm) {
        swapForm.querySelector('input[name="date"]').value = state.swapOptions.selectedDate || '';
        swapForm.addEventListener('submit', handleSwapSubmit);
    }
}

async function loadDashboard() {
    state.dashboard = await api('/api/dashboard');
    renderDashboard();
}

async function loadEmployees() {
    state.employees = await api('/api/employees');
    renderEmployees();
    if (state.role === 'supervisor') {
        await loadDashboard();
    }
}

async function loadSchedule() {
    const response = await api(`/api/schedule?month=${state.selectedMonth}&year=${state.selectedYear}`);
    state.schedule = response.assignments || [];
    state.holidays = response.holidays || [];
    state.workingDaysTarget = response.workingDaysTarget || 26;
    renderSchedule();
}

async function loadLeaveRequests() {
    state.leaveRequests = await api('/api/leave');
    renderLeave();
}

async function loadSwapOptions(date) {
    if (!date) {
        state.swapOptions = { assignedShift: null, candidates: [], selectedDate: '' };
        renderSwap();
        return;
    }

    state.swapOptions = await api(`/api/swap/options?date=${date}`);
    state.swapOptions.selectedDate = date;
    renderSwap();
}

async function refreshCurrentSection() {
    if (state.activeSection === 'dashboard') await loadDashboard();
    if (state.activeSection === 'employees') await loadEmployees();
    if (state.activeSection === 'schedule') await loadSchedule();
    if (state.activeSection === 'leave') await loadLeaveRequests();
    if (state.activeSection === 'swap') await loadSwapOptions(state.swapOptions.selectedDate || '');
}

async function handleLogin(event) {
    event.preventDefault();
    try {
        const session = await api('/api/login', {
            method: 'POST',
            body: {
                role: elements.loginRole.value,
                username: elements.loginUsername.value.trim(),
                password: elements.loginPassword.value
            }
        });
        setSession(session);
        showApp();
        connectEvents();
        await bootstrapApp();
        showToast('Login successful.', 'success');
    } catch (error) {
        showToast(error.message, 'danger');
    }
}

async function handleSignup(event) {
    event.preventDefault();
    try {
        const session = await api('/api/signup', {
            method: 'POST',
            body: {
                role: elements.signupRole.value,
                username: elements.signupUsername.value.trim(),
                password: elements.signupPassword.value
            }
        });
        setSession(session);
        showApp();
        connectEvents();
        await bootstrapApp();
        showToast('Account created successfully.', 'success');
    } catch (error) {
        showToast(error.message, 'danger');
    }
}

async function handleEmployeeSubmit(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    try {
        await api('/api/employees', {
            method: 'POST',
            body: {
                employeeCode: formData.get('employeeCode'),
                name: formData.get('name'),
                email: formData.get('email'),
                password: formData.get('password'),
                shift: formData.get('shift')
            }
        });
        event.currentTarget.reset();
        showToast('Employee created successfully.', 'success');
        await loadEmployees();
    } catch (error) {
        showToast(error.message, 'danger');
    }
}

async function handleScheduleSubmit(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    state.selectedMonth = Number(formData.get('month'));
    state.selectedYear = Number(formData.get('year'));

    try {
        if (state.role === 'supervisor') {
            const response = await api('/api/schedule/generate', {
                method: 'POST',
                body: {
                    month: state.selectedMonth,
                    year: state.selectedYear
                }
            });
            showToast(response.message, 'success');
        }
        await loadSchedule();
        await loadDashboard();
        if (state.role === 'employee') {
            await loadSwapOptions(state.swapOptions.selectedDate || '');
        }
    } catch (error) {
        showToast(error.message, 'danger');
    }
}

async function handleLeaveSubmit(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    try {
        await api('/api/leave', {
            method: 'POST',
            body: {
                date: formData.get('date'),
                reason: formData.get('reason')
            }
        });
        event.currentTarget.reset();
        showToast('Leave request submitted.', 'success');
        await loadLeaveRequests();
        await loadDashboard();
    } catch (error) {
        showToast(error.message, 'danger');
    }
}

async function handleSwapLookup(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    try {
        await loadSwapOptions(formData.get('date'));
        if (!state.swapOptions.assignedShift) {
            showToast('No assigned shift found on that date.', 'danger');
            return;
        }
        showToast('Eligible employees loaded.', 'success');
    } catch (error) {
        showToast(error.message, 'danger');
    }
}

async function handleSwapSubmit(event) {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    try {
        const response = await api('/api/swap', {
            method: 'POST',
            body: {
                date: formData.get('date'),
                employee2Id: Number(formData.get('employee2Id'))
            }
        });
        showToast(response.message, 'success');
        await loadDashboard();
        await loadSchedule();
        await loadSwapOptions(formData.get('date'));
    } catch (error) {
        showToast(error.message, 'danger');
    }
}

function connectEvents() {
    if (!state.token) return;
    if (state.eventSource) state.eventSource.close();

    state.eventSource = new EventSource(`/api/events?token=${encodeURIComponent(state.token)}`);
    state.eventSource.addEventListener('employees:updated', () => refreshCurrentSection().catch(() => {}));
    state.eventSource.addEventListener('schedule:updated', () => {
        if (state.activeSection === 'schedule' || state.activeSection === 'dashboard' || state.activeSection === 'swap') {
            refreshCurrentSection().catch(() => {});
        }
    });
    state.eventSource.addEventListener('leave:updated', () => {
        if (state.activeSection === 'leave' || state.activeSection === 'dashboard') {
            refreshCurrentSection().catch(() => {});
        }
    });
    state.eventSource.addEventListener('swap:completed', () => {
        if (state.activeSection === 'swap' || state.activeSection === 'schedule' || state.activeSection === 'dashboard') {
            refreshCurrentSection().catch(() => {});
        }
    });
}

async function bootstrapApp() {
    updateLayoutForRole();
    await loadDashboard();
    if (state.role === 'supervisor') {
        await loadEmployees();
    } else {
        renderEmployees();
    }
    await loadSchedule();
    await loadLeaveRequests();
    renderSwap();
    setActiveSection('dashboard');
}

elements.loginForm.addEventListener('submit', handleLogin);
elements.signupForm.addEventListener('submit', handleSignup);
elements.tabLogin.addEventListener('click', () => setAuthMode('login'));
elements.tabSignup.addEventListener('click', () => setAuthMode('signup'));
elements.logoutBtn.addEventListener('click', () => {
    clearSession();
    showLogin();
    setAuthMode('login');
    setActiveSection('dashboard');
});

elements.navLinks.forEach((button) => {
    button.addEventListener('click', async () => {
        const section = button.dataset.section;
        setActiveSection(section);
        await refreshCurrentSection();
    });
});

async function initialize() {
    if (!state.token) {
        showLogin();
        return;
    }

    try {
        const me = await api('/api/me');
        state.role = me.role;
        state.user = {
            id: me.id,
            username: me.username,
            email: me.email,
            role: me.role,
            employeeId: me.employee?.id || null,
            name: me.employee?.name || me.username || 'Shift Supervisor'
        };
        localStorage.setItem('role', state.role);
        localStorage.setItem('user', JSON.stringify(state.user));
        showApp();
        connectEvents();
        await bootstrapApp();
    } catch (error) {
        clearSession();
        showLogin();
    }
}

setAuthMode('login');
initialize().catch(() => showLogin());
