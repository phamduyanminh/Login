// Proposals: changes the assistant suggests, stored as PendingAction documents.
//
// Proposing never changes employee data. The admin's Confirm button
// (confirmAction) executes exactly what is stored here, with no further model call.
//
// Every propose function resolves to { ok: true, actionId } or { ok: false, error },
// and never throws for an expected failure (bad values, unknown id, unknown
// department), so the model can explain the problem. A database failure throws
// and fails the whole turn.
//
// confirmAction and cancelAction resolve to { ok: true, ... } or
// { ok: false, status, error }, where status is the HTTP status to answer.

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

export const ACTION_TTL_MS = 10 * 60 * 1000;
export const MAX_PROPOSALS_PER_TURN = 3;

export const EDITABLE_FIELDS = [...TEXT_FIELDS, 'salary'];
export const EXPIRED_ERROR = 'This proposal has expired. Ask again.';
export const NOT_FOUND_ERROR = 'Proposal not found!';
export const ALREADY_RESOLVED_ERROR = 'This proposal was already resolved.';
export const CHANGED_ERROR = 'This employee changed since the proposal. Ask again.';
export const MAX_CREATE_ATTEMPTS = 3;

// 'pending' | 'expired' | 'confirmed' | 'cancelled' | 'failed'
// A pending or executing action is expired from expiresAt on. Executing is
// internal (a confirm is running) and otherwise reads as pending.
export function actionState(action, now = new Date()) {
    const open = action.status === 'pending' || action.status === 'executing';
    if (open && now.getTime() >= new Date(action.expiresAt).getTime()) return 'expired';
    if (action.status === 'executing') return 'pending';
    return action.status;
}

// The department must already exist, ignoring case; the stored spelling wins.
async function matchDepartment(department) {
    const departments = await listDepartments();
    const match = departments.find((d) => d.toLowerCase() === department.toLowerCase());
    if (match) return { ok: true, department: match };
    if (departments.length === 0) {
        return { ok: false, error: 'There are no departments yet. Add the first employee from the employee table.' };
    }
    return { ok: false, error: `Department must be one of: ${departments.join(', ')}.` };
}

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

function stored(action) {
    return { ok: true, actionId: action._id.toString() };
}

// input: the five editable fields (the tool has dropped anything else).
export async function proposeCreate({ userId, conversationId, input }) {
    const fields = validateEmployeeFields(input);
    if (!fields.ok) return { ok: false, error: fields.error };

    const department = await matchDepartment(fields.value.department);
    if (!department.ok) return department;

    const payload = { ...fields.value, department: department.department };
    return stored(await store({ userId, conversationId, type: 'create', payload }));
}

// id: the employee's _id. changes: some of the five editable fields (the tool
// has dropped anything else). Only fields whose value really changes are stored.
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

// The ActionView sent to the panel (section 3.2). The card is built from this
// alone, never from the model's reply. An expired proposal is reported as
// failed, with the same error a confirm would give.
//
// For a create, after.employeeId is payload.employeeId: null until the
// confirm (Task 6) assigns one and stores it there.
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

function pickFields(source) {
    const out = {};
    for (const field of EDITABLE_FIELDS) {
        if (field in source) out[field] = source[field];
    }
    return out;
}

// The proposals made in this turn, as ActionViews, in the order they were made.
export async function actionViews({ actionIds, userId }) {
    if (actionIds.length === 0) return [];
    const actions = await PendingAction.find({ _id: { $in: actionIds }, userId }).lean();
    const byId = new Map(actions.map((action) => [action._id.toString(), action]));
    return actionIds.map((id) => byId.get(id)).filter(Boolean).map((action) => toActionView(action));
}

// A turn that failed after proposing never showed its cards, so its proposals
// can never be confirmed. Mark them failed so the audit trail says so.
export async function failUnshownActions({ actionIds, userId }) {
    if (actionIds.length === 0) return;
    await PendingAction.updateMany(
        { _id: { $in: actionIds }, userId, status: 'pending' },
        { status: 'failed', error: 'The assistant failed before this proposal was shown.' }
    );
}

// A line per earlier proposal in the conversation, for the instructions, so the
// model knows what became of them without the history being edited.
// The employee ID is the only record text included, and only when it looks like
// an ID: anything in the instructions is read as an instruction.
const SAFE_EMPLOYEE_ID = /^[A-Za-z0-9_-]{1,20}$/;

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

function fail(status, error) {
    return { ok: false, status, error };
}

function employeeResult(employee) {
    return { id: employee._id.toString(), ...toEmployeeView(employee) };
}

// The claim matched nothing: the proposal is unknown (or another admin's,
// which looks the same), or it is no longer pending.
async function unclaimable({ actionId, userId }) {
    const action = await PendingAction.findOne({ _id: actionId, userId }).lean();
    if (!action) return fail(404, NOT_FOUND_ERROR);
    return fail(409, ALREADY_RESOLVED_ERROR);
}

function sameRecord(current, before) {
    return ['employeeId', ...EDITABLE_FIELDS].every((field) => current[field] === before?.[field]);
}

// For an update or delete: the record as it is now, if it still matches the
// snapshot shown on the card. Nothing is overwritten that the admin did not see.
async function unchangedTarget(action) {
    const found = await getEmployee(action.targetId);
    if (!found.ok) return found.status === 404 ? fail(404, 'Employee not found!') : found;
    const current = toEmployeeView(found.employee);
    if (!sameRecord(current, action.before)) return fail(409, CHANGED_ERROR);
    return { ok: true, current };
}

// Runs the stored proposal through the employee service, the same code the
// employee table uses. Resolves to { ok: true, employee, set } where set holds
// extra fields to store on the action, or to a failure.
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

// Executes a pending proposal, at most once.
// -> { ok: true, action: ActionView, employee } | { ok: false, status, error }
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

// -> { ok: true, action: ActionView } | { ok: false, status, error }
export async function cancelAction({ actionId, userId }, now = new Date()) {
    const action = await PendingAction.findOneAndUpdate(
        { _id: actionId, userId, status: 'pending' },
        { status: 'cancelled' },
        { returnDocument: 'after' }
    ).lean();
    if (!action) return unclaimable({ actionId, userId });
    return { ok: true, action: toActionView(action, now) };
}
