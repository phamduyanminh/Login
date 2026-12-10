/**
 * @file All employee rules and database access live here, so the employee
 * routes and the chat assistant apply exactly the same checks.
 *
 * Functions that can fail in an expected way resolve to either
 * `{ ok: true, ...data }` or a {@link ServiceFailure}. They never throw for bad
 * input, a bad id or a missing record. The three write functions also turn a
 * database failure into a 500 result, because their 500 messages are part of
 * the API. The read functions let a database failure throw.
 */

import mongoose from 'mongoose';
import Employee from '../models/employee.model.js';

/**
 * An expected failure, carrying the HTTP status to answer with.
 *
 * @typedef {object} ServiceFailure
 * @property {false} ok
 * @property {number} status
 * @property {string} error
 */

/**
 * The five fields an admin can edit, after validation.
 *
 * @typedef {object} EmployeeFields
 * @property {string} firstName
 * @property {string} lastName
 * @property {string} department
 * @property {string} jobTitle
 * @property {number} salary
 */

/**
 * An employee as shown to admins and to the assistant, without database internals.
 *
 * @typedef {EmployeeFields & { employeeId: string }} EmployeeView
 */

/** Projection for users who may not see salaries. */
export const PUBLIC_FIELDS = 'employeeId firstName lastName department jobTitle';
/** Projection for admins. */
export const ADMIN_FIELDS = `${PUBLIC_FIELDS} salary`;
export const TEXT_FIELDS = ['firstName', 'lastName', 'department', 'jobTitle'];
export const MAX_TEXT_LENGTH = 100;
export const MAX_SEARCH_RESULTS = 10;

/**
 * @param {number} status
 * @param {string} error
 * @returns {ServiceFailure}
 */
function fail(status, error) {
    return { ok: false, status, error };
}

/**
 * Checks that every text field is a non-empty string within MAX_TEXT_LENGTH.
 *
 * @param {object} body
 * @returns {{ ok: true, value: object } | ServiceFailure} The trimmed text fields.
 */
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

/**
 * Checks that the salary is a finite number of 0 or more.
 *
 * @param {*} salary
 * @returns {{ ok: true, value: number } | ServiceFailure} The salary rounded to a whole number.
 */
function checkSalary(salary) {
    if (typeof salary !== 'number' || !Number.isFinite(salary) || salary < 0) {
        return fail(400, 'Salary must be a number of 0 or more!');
    }
    return { ok: true, value: Math.round(salary) };
}

/**
 * Checks that an id is a valid MongoDB ObjectId.
 *
 * @param {*} id
 * @returns {{ ok: true } | ServiceFailure}
 */
function checkId(id) {
    if (!mongoose.isValidObjectId(id)) return fail(400, 'Invalid employee id!');
    return { ok: true };
}

/**
 * Checks the five editable fields. Text is trimmed; salary is rounded.
 *
 * @param {object} [body]
 * @returns {{ ok: true, value: EmployeeFields } | ServiceFailure}
 */
export function validateEmployeeFields(body) {
    body = body ?? {};
    const text = checkTextFields(body);
    if (!text.ok) return text;
    const salary = checkSalary(body.salary);
    if (!salary.ok) return salary;
    return { ok: true, value: { ...text.value, salary: salary.value } };
}

/**
 * Creates an employee. Checks run in the same order as always: text fields,
 * then employeeId, then salary.
 *
 * @param {object} [input] - The five editable fields plus `employeeId`.
 * @returns {Promise<{ ok: true, employee: object } | ServiceFailure>} 409 when the
 *     employeeId is taken, 500 when the database fails.
 */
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

/**
 * Replaces an employee's editable fields. All five are required; the
 * employeeId never changes.
 *
 * @param {string} id - The employee's MongoDB _id.
 * @param {object} [input] - The five editable fields.
 * @returns {Promise<{ ok: true, employee: object } | ServiceFailure>} The updated document.
 */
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

/**
 * Deletes an employee.
 *
 * @param {string} id - The employee's MongoDB _id.
 * @returns {Promise<{ ok: true, employee: object } | ServiceFailure>} The deleted document.
 */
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

/**
 * Finds one employee by MongoDB _id, with the admin fields.
 *
 * @param {string} id
 * @returns {Promise<{ ok: true, employee: object } | ServiceFailure>}
 */
export async function getEmployee(id) {
    const idCheck = checkId(id);
    if (!idCheck.ok) return idCheck;

    const employee = await Employee.findById(id, ADMIN_FIELDS);
    if (!employee) return fail(404, 'Employee not found!');
    return { ok: true, employee };
}

/**
 * Escapes regex metacharacters so user text is matched literally.
 *
 * @param {string} text
 * @returns {string}
 */
function escapeRegex(text) {
    return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Case-insensitive substring match on employeeId, first name, last name, full
 * name, department or job title. An empty query matches everyone.
 *
 * @param {string} query
 * @returns {Promise<{ ok: true, total: number, truncated: boolean, employees: object[] }>}
 *     At most MAX_SEARCH_RESULTS employees, sorted by department then employeeId;
 *     `total` counts every match.
 */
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

/**
 * Lists every department in use, sorted alphabetically.
 *
 * @returns {Promise<string[]>}
 */
export async function listDepartments() {
    const departments = await Employee.distinct('department');
    return departments.sort((a, b) => a.localeCompare(b));
}

/**
 * Computes the next employee ID: one more than the highest `E<number>` ID,
 * padded to at least three digits (E001, E002, ...). Two callers can get the
 * same ID; the unique index rejects the second insert.
 *
 * @returns {Promise<string>}
 */
export async function nextEmployeeId() {
    const rows = await Employee.find({ employeeId: /^E\d+$/ }, 'employeeId').lean();
    const highest = rows.reduce((max, row) => Math.max(max, parseInt(row.employeeId.slice(1), 10)), 0);
    return `E${String(highest + 1).padStart(3, '0')}`;
}

/**
 * Copies the public and admin fields of an employee document.
 *
 * @param {object} employee - A Mongoose document or lean object.
 * @returns {EmployeeView}
 */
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
