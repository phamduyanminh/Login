import mongoose from 'mongoose';
import Employee from '../models/employee.model.js';

// All employee rules and database access live here, so the employee routes
// and the chat assistant apply exactly the same checks.
//
// Functions that can fail in an expected way resolve to one of:
//   { ok: true, ...data }
//   { ok: false, status: number, error: string }
// They never throw for bad input, a bad id or a missing record. The three write
// functions also turn a database failure into a 500 result, because their 500
// messages are part of the API. The read functions let a database failure throw.

export const PUBLIC_FIELDS = 'employeeId firstName lastName department jobTitle';
export const ADMIN_FIELDS = `${PUBLIC_FIELDS} salary`;
export const TEXT_FIELDS = ['firstName', 'lastName', 'department', 'jobTitle'];
export const MAX_TEXT_LENGTH = 100;
export const MAX_SEARCH_RESULTS = 10;

function fail(status, error) {
    return { ok: false, status, error };
}

function checkTextFields(body) {
    const value = {};
    for (const field of TEXT_FIELDS) {
        const text = body[field];
        if (typeof text !== 'string' || text.trim() === '') {
            return fail(400, 'Name, department and job title are required!');
        }
        if (text.trim().length > MAX_TEXT_LENGTH) {
            return fail(400, `Fields must be ${MAX_TEXT_LENGTH} characters or fewer!`);
        }
        value[field] = text.trim();
    }
    return { ok: true, value };
}

function checkSalary(salary) {
    if (typeof salary !== 'number' || !Number.isFinite(salary) || salary < 0) {
        return fail(400, 'Salary must be a number of 0 or more!');
    }
    return { ok: true, value: Math.round(salary) };
}

function checkId(id) {
    if (!mongoose.isValidObjectId(id)) return fail(400, 'Invalid employee id!');
    return { ok: true };
}

// Checks the five editable fields. Text is trimmed; salary is rounded.
export function validateEmployeeFields(body) {
    body = body ?? {};
    const text = checkTextFields(body);
    if (!text.ok) return text;
    const salary = checkSalary(body.salary);
    if (!salary.ok) return salary;
    return { ok: true, value: { ...text.value, salary: salary.value } };
}

// input: the five editable fields plus employeeId.
// Checks run in the same order as always: text fields, then employeeId, then salary.
export async function createEmployee(input) {
    input = input ?? {};
    const text = checkTextFields(input);
    if (!text.ok) return text;

    if (typeof input.employeeId !== 'string' || input.employeeId.trim() === '') {
        return fail(400, 'Employee id is required!');
    }

    const salary = checkSalary(input.salary);
    if (!salary.ok) return salary;

    const employee = { ...text.value, employeeId: input.employeeId.trim(), salary: salary.value };
    try {
        return { ok: true, employee: await Employee.create(employee) };
    } catch (error) {
        if (error.code === 11000) return fail(409, 'Employee id already exists!');
        console.error('Create employee error: ', error);
        return fail(500, 'Could not create the employee!');
    }
}

// All five editable fields are required. The employeeId never changes.
export async function updateEmployee(id, input) {
    const idCheck = checkId(id);
    if (!idCheck.ok) return idCheck;

    const fields = validateEmployeeFields(input);
    if (!fields.ok) return fields;

    try {
        const employee = await Employee.findByIdAndUpdate(
            id,
            fields.value,
            { returnDocument: 'after', runValidators: true, projection: ADMIN_FIELDS }
        );
        if (!employee) return fail(404, 'Employee not found!');
        return { ok: true, employee };
    } catch (error) {
        console.error('Update employee error: ', error);
        return fail(500, 'Could not update the employee!');
    }
}

export async function deleteEmployee(id) {
    const idCheck = checkId(id);
    if (!idCheck.ok) return idCheck;

    try {
        const employee = await Employee.findByIdAndDelete(id);
        if (!employee) return fail(404, 'Employee not found!');
        return { ok: true, employee };
    } catch (error) {
        console.error('Delete employee error: ', error);
        return fail(500, 'Could not delete the employee!');
    }
}

// One employee by MongoDB.
export async function getEmployee(id) {
    const idCheck = checkId(id);
    if (!idCheck.ok) return idCheck;

    const employee = await Employee.findById(id, ADMIN_FIELDS);
    if (!employee) return fail(404, 'Employee not found!');
    return { ok: true, employee };
}

function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Case-insensitive substring match on employeeId, first name, last name, department or job title.
// Returns at most MAX_SEARCH_RESULTS, sorted by department then employeeId.
export async function searchEmployees(query) {
    const text = typeof query === 'string' ? query.trim() : '';
    let filter = {};
    if (text !== '') {
        const pattern = new RegExp(escapeRegex(text), 'i');
        filter = {
            $or: [
                { employeeId: pattern },
                { firstName: pattern },
                { lastName: pattern },
                { department: pattern },
                { jobTitle: pattern },
                { $expr: { $regexMatch: { input: { $concat: ['$firstName', ' ', '$lastName'] }, regex: pattern } } }
            ]
        };
    }

    const [total, employees] = await Promise.all([
        Employee.countDocuments(filter),
        Employee.find(filter, ADMIN_FIELDS).sort({ department: 1, employeeId: 1 }).limit(MAX_SEARCH_RESULTS)
    ]);
    return { ok: true, total, truncated: total > MAX_SEARCH_RESULTS, employees };
}

// Every department in use, sorted.
export async function listDepartments() {
    const departments = await Employee.distinct('department');
    return departments.sort((a, b) => a.localeCompare(b));
}


export async function nextEmployeeId() {
    const rows = await Employee.find({ employeeId: /^E\d+$/ }, 'employeeId').lean();
    const highest = rows.reduce((max, row) => Math.max(max, parseInt(row.employeeId.slice(1), 10)), 0);
    return `E${String(highest + 1).padStart(3, '0')}`;
}

// The person's fields
export function toEmployeeView(employee) {
    return {
        employeeId: employee.employeeId,
        firstName: employee.firstName,
        lastName: employee.lastName,
        department: employee.department,
        jobTitle: employee.jobTitle,
        salary: employee.salary
    };
}
