PRAGMA foreign_keys = ON;

DROP TABLE IF EXISTS swapRequests;
DROP TABLE IF EXISTS leaveRequests;
DROP TABLE IF EXISTS schedules;
DROP TABLE IF EXISTS employees;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('supervisor', 'employee')),
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE employees (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    userId INTEGER UNIQUE,
    employeeCode TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    shift TEXT NOT NULL DEFAULT 'Morning' CHECK (shift IN ('Morning', 'Afternoon', 'Night')),
    shiftCount INTEGER NOT NULL DEFAULT 0,
    onLeave INTEGER NOT NULL DEFAULT 0 CHECK (onLeave IN (0, 1)),
    FOREIGN KEY (userId) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE schedules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employeeId INTEGER NOT NULL,
    date TEXT NOT NULL,
    shift TEXT NOT NULL CHECK (shift IN ('Morning', 'Afternoon', 'Night')),
    UNIQUE (employeeId, date),
    FOREIGN KEY (employeeId) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE TABLE leaveRequests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employeeId INTEGER NOT NULL,
    date TEXT NOT NULL,
    reason TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'Pending' CHECK (status IN ('Pending', 'Approved', 'Rejected')),
    createdAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (employeeId) REFERENCES employees(id) ON DELETE CASCADE
);

CREATE TABLE swapRequests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    employee1Id INTEGER NOT NULL,
    employee2Id INTEGER NOT NULL,
    date TEXT NOT NULL,
    employee1OldShift TEXT NOT NULL,
    employee2OldShift TEXT NOT NULL,
    swappedAt TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (employee1Id) REFERENCES employees(id) ON DELETE CASCADE,
    FOREIGN KEY (employee2Id) REFERENCES employees(id) ON DELETE CASCADE
);

INSERT INTO users (email, password, role) VALUES
('supervisor@smartshiftpro.com', '$2a$10$zx2rDKX0E4KFis6oRP.9m.VZQkO9dcUMhLro44lc0Xn9HesvX/8e.', 'supervisor'),
('alex@smartshiftpro.com', '$2a$10$zx2rDKX0E4KFis6oRP.9m.VZQkO9dcUMhLro44lc0Xn9HesvX/8e.', 'employee'),
('maya@smartshiftpro.com', '$2a$10$zx2rDKX0E4KFis6oRP.9m.VZQkO9dcUMhLro44lc0Xn9HesvX/8e.', 'employee'),
('liam@smartshiftpro.com', '$2a$10$zx2rDKX0E4KFis6oRP.9m.VZQkO9dcUMhLro44lc0Xn9HesvX/8e.', 'employee');

INSERT INTO employees (userId, employeeCode, name, shift, shiftCount, onLeave) VALUES
((SELECT id FROM users WHERE email = 'alex@smartshiftpro.com'), 'EMP-101', 'Alex Carter', 'Morning', 6, 0),
((SELECT id FROM users WHERE email = 'maya@smartshiftpro.com'), 'EMP-102', 'Maya Patel', 'Afternoon', 5, 0),
((SELECT id FROM users WHERE email = 'liam@smartshiftpro.com'), 'EMP-103', 'Liam Chen', 'Night', 4, 0);

INSERT INTO leaveRequests (employeeId, date, reason, status) VALUES
((SELECT id FROM employees WHERE employeeCode = 'EMP-102'), date('now', '+4 day'), 'Family event', 'Pending'),
((SELECT id FROM employees WHERE employeeCode = 'EMP-103'), date('now', '+6 day'), 'Medical appointment', 'Approved');
