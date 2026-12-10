/**
 * @file Proposals: changes the assistant suggests, stored as PendingAction documents.
 *
 * Proposing never changes employee data. The admin's Confirm button
 * (confirmAction) executes exactly what is stored here, with no further model call.
 *
 * Every propose function resolves to a {@link ProposeResult} and never throws
 * for an expected failure (bad values, unknown id, unknown department), so the
 * model can explain the problem. A database failure throws and fails the whole turn.
 *
 * confirmAction and cancelAction resolve to `{ ok: true, ... }` or a
 * {@link ResolveFailure}.
 */

import PendingAction from '../models/pendingAction.model.js';
import {
    TEXT_FIELDS,
    createEmployee,
    deleteEmployee,
    getEmployee,
    listDepartments,
    nextEmployeeId,
    toEmployeeView,
    updateEmployee,
    validateEmployeeFields
} from '../services/employeeService.js';

/**
 * @typedef {import('../services/employeeService.js').EmployeeView} EmployeeView
 */

/**
 * The result of a propose function, returned to the model.
 *
 * @typedef {{ ok: true, actionId: string } | { ok: false, error: string }} ProposeResult
 */

/**
 * A failed confirm or cancel, where status is the HTTP status to answer.
 *
 * @typedef {object} ResolveFailure
 * @property {false} ok
 * @property {number} status
 * @property {string} error
 */

/**
 * A proposal as sent to the chat panel. The card is built from this alone,
 * never from the model's reply. See "ActionView" in
 * docs/AI agent chatbot implementation.md.
 *
 * @typedef {object} ActionView
 * @property {string} id
 * @property {'create' | 'update' | 'delete'} type
 * @property {'pending' | 'confirmed' | 'cancelled' | 'failed'} status
 * @property {string} expiresAt - ISO 8601 date.
 * @property {EmployeeView | null} before - The record when proposed; null for a create.
 * @property {EmployeeView | null} after - The record as it would be; null for a delete.
 *     For a pending create, after.employeeId is null.
 * @property {string | null} error
 */

/** How long a proposal can be confirmed, in milliseconds. */
export const ACTION_TTL_MS = 10 * 60 * 1000;
/** Most proposals the assistant can store in one turn. */
export const MAX_PROPOSALS_PER_TURN = 3;

/** The fields a proposal can set: the four text fields and salary. */
export const EDITABLE_FIELDS = [...TEXT_FIELDS, 'salary'];
export const EXPIRED_ERROR = 'This proposal has expired. Ask again.';
export const NOT_FOUND_ERROR = 'Proposal not found!';
export const ALREADY_RESOLVED_ERROR = 'This proposal was already resolved.';
export const CHANGED_ERROR = 'This employee changed since the proposal. Ask again.';
/** Tries at assigning a free employee ID when confirming a create. */
export const MAX_CREATE_ATTEMPTS = 3;

/**
 * The state of a proposal as clients see it. A pending or executing action is
 * expired from expiresAt on. Executing is internal (a confirm is running) and
 * otherwise reads as pending.
 *
 * @param {object} action - A PendingAction document or lean object.
 * @param {Date} [now]
 * @returns {'pending' | 'expired' | 'confirmed' | 'cancelled' | 'failed'}
 */
export function actionState(action, now = new Date()) {
    const open = action.status === 'pending' || action.status === 'executing';
    if (open && now.getTime() >= new Date(action.expiresAt).getTime()) return 'expired';
    if (action.status === 'executing') return 'pending';
    return action.status;
}

/**
 * Finds an existing department, ignoring case; the stored spelling wins.
 *
 * @param {string} department
 * @returns {Promise<{ ok: true, department: string } | { ok: false, error: string }>}
 */
async function matchDepartment(department) {
    const departments = await listDepartments();
    const match = departments.find((d) => d.toLowerCase() === department.toLowerCase());
    if (match) return { ok: true, department: match };
    if (departments.length === 0) {
        return { ok: false, error: 'There are no departments yet. Add the first employee from the employee table.' };
    }
    return { ok: false, error: `Department must be one of: ${departments.join(', ')}.` };
}

/**
 * Saves a new pending proposal that expires ACTION_TTL_MS from now.
 *
 * @param {object} fields - The PendingAction fields to store.
 * @returns {Promise<object>} The created document.
 */
function store({ userId, conversationId, type, targetId = null, payload, before = null }) {
    return PendingAction.create({
        userId,
        conversationId,
        type,
        targetId,
        payload,
        before,
        status: 'pending',
        expiresAt: new Date(Date.now() + ACTION_TTL_MS)
    });
}

/**
 * @param {object} action - The stored PendingAction.
 * @returns {ProposeResult}
 */
function stored(action) {
    return { ok: true, actionId: action._id.toString() };
}

/**
 * Proposes adding an employee. The employee ID is assigned only on confirm.
 *
 * @param {object} params
 * @param {string} params.userId
 * @param {string} params.conversationId
 * @param {object} params.input - The five editable fields (the tool has dropped anything else).
 * @returns {Promise<ProposeResult>}
 */
export async function proposeCreate({ userId, conversationId, input }) {
    const fields = validateEmployeeFields(input);
    if (!fields.ok) return { ok: false, error: fields.error };

    const department = await matchDepartment(fields.value.department);
    if (!department.ok) return department;

    const payload = { ...fields.value, department: department.department };
    return stored(await store({ userId, conversationId, type: 'create', payload }));
}

/**
 * Proposes changing an employee. Only fields whose value really changes are stored.
 *
 * @param {object} params
 * @param {string} params.userId
 * @param {string} params.conversationId
 * @param {string} params.id - The employee's MongoDB _id.
 * @param {object} params.changes - Some of the five editable fields (the tool
 *     has dropped anything else).
 * @returns {Promise<ProposeResult>}
 */
export async function proposeUpdate({ userId, conversationId, id, changes }) {
    if (Object.keys(changes).length === 0) return { ok: false, error: 'No changes were given.' };

    const found = await getEmployee(id);
    if (!found.ok) return { ok: false, error: found.error };
    const before = toEmployeeView(found.employee);

    // Merge onto the current record and validate the result as a whole.
    const { employeeId: _employeeId, ...current } = before;
    const fields = validateEmployeeFields({ ...current, ...changes });
    if (!fields.ok) return { ok: false, error: fields.error };
    const merged = fields.value;

    if ('department' in changes && merged.department !== before.department) {
        const department = await matchDepartment(merged.department);
        if (!department.ok) return department;
        merged.department = department.department;
    }

    const payload = {};
    for (const field of EDITABLE_FIELDS) {
        if (merged[field] !== before[field]) payload[field] = merged[field];
    }
    if (Object.keys(payload).length === 0) {
        return { ok: false, error: 'Those values are the same as the current record, so there is nothing to change.' };
    }

    return stored(await store({
        userId, conversationId, type: 'update', targetId: found.employee._id, payload, before
    }));
}

/**
 * Proposes deleting an employee.
 *
 * @param {object} params
 * @param {string} params.userId
 * @param {string} params.conversationId
 * @param {string} params.id - The employee's MongoDB _id.
 * @returns {Promise<ProposeResult>}
 */
export async function proposeDelete({ userId, conversationId, id }) {
    const found = await getEmployee(id);
    if (!found.ok) return { ok: false, error: found.error };

    return stored(await store({
        userId,
        conversationId,
        type: 'delete',
        targetId: found.employee._id,
        payload: {},
        before: toEmployeeView(found.employee)
    }));
}

/**
 * Builds the ActionView sent to the panel. An expired proposal is reported as
 * failed, with the same error a confirm would give.
 *
 * For a create, `after.employeeId` is `payload.employeeId`: null until
 * confirmAction assigns one and stores it there.
 *
 * @param {object} action - A PendingAction document or lean object.
 * @param {Date} [now]
 * @returns {ActionView}
 */
export function toActionView(action, now = new Date()) {
    let status = actionState(action, now);
    let error = action.error ?? null;
    if (status === 'expired') {
        status = 'failed';
        error = EXPIRED_ERROR;
    }

    let after = null;
    if (action.type === 'create') {
        after = { employeeId: action.payload.employeeId ?? null, ...pickFields(action.payload) };
    } else if (action.type === 'update') {
        after = { ...action.before, ...pickFields(action.payload) };
    }

    return {
        id: action._id.toString(),
        type: action.type,
        status,
        expiresAt: new Date(action.expiresAt).toISOString(),
        before: action.before ?? null,
        after,
        error
    };
}

/**
 * Copies the editable fields present in `source`.
 *
 * @param {object} source
 * @returns {object}
 */
function pickFields(source) {
    const out = {};
    for (const field of EDITABLE_FIELDS) {
        if (field in source) out[field] = source[field];
    }
    return out;
}

/**
 * Loads the proposals made in this turn. Ids that are not the user's are skipped.
 *
 * @param {object} params
 * @param {string[]} params.actionIds
 * @param {string} params.userId
 * @returns {Promise<ActionView[]>} In the order of `actionIds`.
 */
export async function actionViews({ actionIds, userId }) {
    if (actionIds.length === 0) return [];
    const actions = await PendingAction.find({ _id: { $in: actionIds }, userId }).lean();
    const byId = new Map(actions.map((action) => [action._id.toString(), action]));
    return actionIds.map((id) => byId.get(id)).filter(Boolean).map((action) => toActionView(action));
}

/**
 * Marks a failed turn's pending proposals as failed. A turn that failed after
 * proposing never showed its cards, so its proposals can never be confirmed;
 * this makes the audit trail say so.
 *
 * @param {object} params
 * @param {string[]} params.actionIds
 * @param {string} params.userId
 * @returns {Promise<void>}
 */
export async function failUnshownActions({ actionIds, userId }) {
    if (actionIds.length === 0) return;
    await PendingAction.updateMany(
        { _id: { $in: actionIds }, userId, status: 'pending' },
        { status: 'failed', error: 'The assistant failed before this proposal was shown.' }
    );
}

/**
 * The employee ID is the only record text put in the instructions, and only
 * when it looks like an ID: anything in the instructions is read as an instruction.
 */
const SAFE_EMPLOYEE_ID = /^[A-Za-z0-9_-]{1,20}$/;

/**
 * Describes each earlier proposal in the conversation in one line, for the
 * instructions, so the model knows what became of them without the history
 * being edited.
 *
 * @param {object} params
 * @param {string} params.conversationId
 * @param {string} params.userId
 * @param {Date} [now]
 * @returns {Promise<string[]>} Lines such as `- update E012: confirmed`, oldest first.
 */
export async function proposalSummary({ conversationId, userId }, now = new Date()) {
    const actions = await PendingAction.find({ conversationId, userId }).sort({ createdAt: 1 }).lean();
    return actions.map((action) => {
        const employeeId = action.type === 'create' ? action.payload?.employeeId : action.before?.employeeId;
        let subject = action.type === 'create' ? 'new employee' : 'an employee';
        if (typeof employeeId === 'string' && SAFE_EMPLOYEE_ID.test(employeeId)) subject = employeeId;
        return `- ${action.type} ${subject}: ${actionState(action, now)}`;
    });
}

// ---- Confirm and cancel ------------------------------------------------

/**
 * @param {number} status
 * @param {string} error
 * @returns {ResolveFailure}
 */
function fail(status, error) {
    return { ok: false, status, error };
}

/**
 * @param {object} employee - An employee document.
 * @returns {EmployeeView & { id: string }}
 */
function employeeResult(employee) {
    return { id: employee._id.toString(), ...toEmployeeView(employee) };
}

/**
 * Explains why a claim matched nothing: the proposal is unknown (or another
 * admin's, which looks the same), or it is no longer pending.
 *
 * @param {object} params
 * @param {string} params.actionId
 * @param {string} params.userId
 * @returns {Promise<ResolveFailure>} 404 or 409.
 */
async function unclaimable({ actionId, userId }) {
    const action = await PendingAction.findOne({ _id: actionId, userId }).lean();
    if (!action) return fail(404, NOT_FOUND_ERROR);
    return fail(409, ALREADY_RESOLVED_ERROR);
}

/**
 * Whether the employee ID and editable fields match the snapshot.
 *
 * @param {EmployeeView} current
 * @param {EmployeeView | null} before
 * @returns {boolean}
 */
function sameRecord(current, before) {
    return ['employeeId', ...EDITABLE_FIELDS].every((field) => current[field] === before?.[field]);
}

/**
 * For an update or delete: the record as it is now, if it still matches the
 * snapshot shown on the card. Nothing is overwritten that the admin did not see.
 *
 * @param {object} action - The claimed PendingAction.
 * @returns {Promise<{ ok: true, current: EmployeeView } | ResolveFailure>}
 */
async function unchangedTarget(action) {
    const found = await getEmployee(action.targetId);
    if (!found.ok) return found.status === 404 ? fail(404, 'Employee not found!') : found;
    const current = toEmployeeView(found.employee);
    if (!sameRecord(current, action.before)) return fail(409, CHANGED_ERROR);
    return { ok: true, current };
}

/**
 * Runs the stored proposal through the employee service, the same code the
 * employee table uses.
 *
 * @param {object} action - The claimed PendingAction.
 * @returns {Promise<{ ok: true, employee: object, set: object } | ResolveFailure>}
 *     `set` holds extra fields to store on the action.
 */
async function executeAction(action) {
    if (action.type === 'create') {
        // The ID is assigned now. Someone may take the same ID between reading
        // and writing it; the unique index answers 409, so try again.
        let result;
        for (let attempt = 0; attempt < MAX_CREATE_ATTEMPTS; attempt++) {
            const employeeId = await nextEmployeeId();
            result = await createEmployee({ ...pickFields(action.payload), employeeId });
            if (result.ok) {
                return {
                    ok: true,
                    employee: result.employee,
                    set: { resultId: result.employee._id, 'payload.employeeId': result.employee.employeeId }
                };
            }
            if (result.status !== 409) break;
        }
        return fail(result.status, result.error);
    }

    const target = await unchangedTarget(action);
    if (!target.ok) return target;

    if (action.type === 'update') {
        // The service needs all five fields: the current ones, with the proposed changes on top.
        const fields = { ...pickFields(target.current), ...pickFields(action.payload) };
        const result = await updateEmployee(action.targetId, fields);
        return result.ok ? { ok: true, employee: result.employee, set: {} } : fail(result.status, result.error);
    }

    const result = await deleteEmployee(action.targetId);
    return result.ok ? { ok: true, employee: result.employee, set: {} } : fail(result.status, result.error);
}

/**
 * Executes a pending proposal, at most once.
 *
 * @param {object} params
 * @param {string} params.actionId
 * @param {string} params.userId
 * @param {Date} [now]
 * @returns {Promise<{ ok: true, action: ActionView, employee: EmployeeView & { id: string } } | ResolveFailure>}
 * @throws If a database read fails; the claim is released first.
 */
export async function confirmAction({ actionId, userId }, now = new Date()) {
    // One atomic claim: of two simultaneous confirms (a double click), only one
    // gets the action; the other finds it no longer pending.
    const action = await PendingAction.findOneAndUpdate(
        { _id: actionId, userId, status: 'pending' },
        { status: 'executing' },
        { returnDocument: 'after' }
    ).lean();
    if (!action) return unclaimable({ actionId, userId });

    let outcome;
    if (actionState(action, now) === 'expired') {
        outcome = fail(410, EXPIRED_ERROR);
    } else {
        try {
            outcome = await executeAction(action);
        } catch (error) {
            // Only reads throw (the writes report their own failures), so no
            // change was made: release the claim so the admin can try again.
            await PendingAction.updateOne({ _id: action._id, status: 'executing' }, { status: 'pending' });
            throw error;
        }
    }

    // An expired proposal, a changed or missing employee and a service error all
    // leave the action failed, with the reason stored.
    const update = outcome.ok
        ? { $set: { status: 'confirmed', error: null, ...outcome.set } }
        : { $set: { status: 'failed', error: outcome.error } };
    const finished = await PendingAction.findOneAndUpdate(
        { _id: action._id, status: 'executing' },
        update,
        { returnDocument: 'after' }
    ).lean();

    if (!outcome.ok) return outcome;
    return { ok: true, action: toActionView(finished, now), employee: employeeResult(outcome.employee) };
}

/**
 * Cancels a pending proposal.
 *
 * @param {object} params
 * @param {string} params.actionId
 * @param {string} params.userId
 * @param {Date} [now]
 * @returns {Promise<{ ok: true, action: ActionView } | ResolveFailure>}
 */
export async function cancelAction({ actionId, userId }, now = new Date()) {
    const action = await PendingAction.findOneAndUpdate(
        { _id: actionId, userId, status: 'pending' },
        { status: 'cancelled' },
        { returnDocument: 'after' }
    ).lean();
    if (!action) return unclaimable({ actionId, userId });
    return { ok: true, action: toActionView(action, now) };
}
