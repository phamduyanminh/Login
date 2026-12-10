/**
 * @file The tools the assistant can call.
 *
 * The declared schemas are a hint to the model, not a guarantee, so every tool
 * checks the shape of its input itself before doing any work.
 */

import { searchEmployees, listDepartments, toEmployeeView } from '../services/employeeService.js';
import {
    EDITABLE_FIELDS,
    MAX_PROPOSALS_PER_TURN,
    proposeCreate,
    proposeDelete,
    proposeUpdate
} from './proposals.js';

// Errors returned to the model as { ok: false, error }.
export const UNKNOWN_TOOL = 'Unknown tool.';
export const INVALID_INPUT = 'Invalid tool input.';
export const TOO_MANY_PROPOSALS = 'Too many proposals in one message. Ask for fewer changes at a time.';

/**
 * Whether a value is a plain object (not null, an array, or a class instance).
 *
 * @param {*} value
 * @returns {boolean}
 */
function isPlainObject(value) {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
}

/**
 * Copies only the editable fields that are present; anything else is dropped.
 *
 * @param {object} source
 * @returns {object}
 */
function pickEditable(source) {
    const out = {};
    for (const field of EDITABLE_FIELDS) {
        if (Object.hasOwn(source, field)) out[field] = source[field];
    }
    return out;
}

const searchEmployeesTool = {
    declaration: {
        name: 'search_employees',
        description: 'Search employee records. The query is matched, ignoring case, as part of the employee ID, '
            + 'first name, last name, full name, department or job title. An empty query lists everyone. '
            + 'Returns at most 10 employees (truncated is true when more matched) and every existing department. '
            + 'Each employee has an id to use with the propose tools.',
        parametersJsonSchema: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: 'Text to look for, such as "E012", "Emma", "emma johnson" or "Engineering". Use "" to list everyone.'
                }
            },
            required: ['query']
        }
    },

    async execute(args) {
        if (typeof args.query !== 'string') return { ok: false, error: INVALID_INPUT };

        const [result, departments] = await Promise.all([
            searchEmployees(args.query),
            listDepartments()
        ]);
        return {
            ok: true,
            total: result.total,
            truncated: result.truncated,
            employees: result.employees.map((employee) => ({
                id: employee._id.toString(),
                ...toEmployeeView(employee)
            })),
            departments
        };
    }
};

/** Schema for the `id` argument of the update and delete tools. */
const ID_PROPERTY = {
    type: 'string',
    description: 'The id value of the employee, exactly as returned by search_employees (not the employee ID such as E012).'
};

/** Schemas for the five editable fields. */
const FIELD_PROPERTIES = {
    firstName: { type: 'string', description: 'First name.' },
    lastName: { type: 'string', description: 'Last name.' },
    department: { type: 'string', description: 'One of the existing departments returned by search_employees.' },
    jobTitle: { type: 'string', description: 'Job title.' },
    salary: { type: 'number', description: 'Yearly salary as a plain number, 0 or more, such as 85000.' }
};

/** Appended to every propose tool's description. */
const PROPOSAL_NOTE = 'This only creates a proposal: nothing changes until the admin presses Confirm in the app.';

// Propose tools are marked `proposes: true` and get { userId, conversationId }
// as a second argument to execute.
const proposeCreateTool = {
    proposes: true,
    declaration: {
        name: 'propose_create_employee',
        description: `Propose adding a new employee. All five fields are required; the employee ID is assigned by the system. ${PROPOSAL_NOTE}`,
        parametersJsonSchema: {
            type: 'object',
            properties: FIELD_PROPERTIES,
            required: EDITABLE_FIELDS
        }
    },

    async execute(args, context) {
        return proposeCreate({ ...context, input: pickEditable(args) });
    }
};

const proposeUpdateTool = {
    proposes: true,
    declaration: {
        name: 'propose_update_employee',
        description: `Propose changing one employee's details. Give only the fields that change. ${PROPOSAL_NOTE}`,
        parametersJsonSchema: {
            type: 'object',
            properties: {
                id: ID_PROPERTY,
                changes: {
                    type: 'object',
                    description: 'The new values, only for the fields that change.',
                    properties: FIELD_PROPERTIES
                }
            },
            required: ['id', 'changes']
        }
    },

    async execute(args, context) {
        if (typeof args.id !== 'string' || !isPlainObject(args.changes)) {
            return { ok: false, error: INVALID_INPUT };
        }
        return proposeUpdate({ ...context, id: args.id, changes: pickEditable(args.changes) });
    }
};

const proposeDeleteTool = {
    proposes: true,
    declaration: {
        name: 'propose_delete_employee',
        description: `Propose deleting one employee. ${PROPOSAL_NOTE}`,
        parametersJsonSchema: {
            type: 'object',
            properties: { id: ID_PROPERTY },
            required: ['id']
        }
    },

    async execute(args, context) {
        if (typeof args.id !== 'string') return { ok: false, error: INVALID_INPUT };
        return proposeDelete({ ...context, id: args.id });
    }
};

const TOOLS = [searchEmployeesTool, proposeCreateTool, proposeUpdateTool, proposeDeleteTool];
const BY_NAME = new Map(TOOLS.map((tool) => [tool.declaration.name, tool]));

/**
 * Builds the tools for one turn. It is called once per request, so each turn
 * gets its own closure, which holds the per-turn proposal count.
 *
 * @param {object} context - Stored on each proposal: who proposed it, and where.
 * @param {string} context.userId
 * @param {string} context.conversationId
 * @returns {{
 *     declarations: object[],
 *     createdActionIds: string[],
 *     execute: (name: string, args: object) => Promise<object>
 * }}
 *     - `declarations`: the FunctionDeclarations sent to Gemini.
 *     - `createdActionIds`: the proposals stored so far in this turn, so the
 *       route can mark them failed if the turn fails before their cards are shown.
 *     - `execute`: runs one tool and resolves to the result that goes back to
 *       the model as the function response. Expected failures resolve to
 *       `{ ok: false, error }`; only an unexpected failure (the database is
 *       down) throws, which fails the whole turn with a 502 and saves nothing.
 */
export function buildTools({ userId, conversationId }) {
    const context = { userId, conversationId };
    const createdActionIds = [];

    return {
        declarations: TOOLS.map((tool) => tool.declaration),
        createdActionIds,

        async execute(name, args) {
            const tool = BY_NAME.get(name);
            if (!tool) return { ok: false, error: UNKNOWN_TOOL };
            if (!isPlainObject(args)) return { ok: false, error: INVALID_INPUT };
            if (!tool.proposes) return tool.execute(args);

            // Only stored proposals count towards the limit. agent.js runs calls
            // one at a time, so the count cannot race.
            if (createdActionIds.length >= MAX_PROPOSALS_PER_TURN) {
                return { ok: false, error: TOO_MANY_PROPOSALS };
            }
            const result = await tool.execute(args, context);
            if (!result.ok) return result;
            createdActionIds.push(result.actionId);
            return { ...result, status: 'pending' };
        }
    };
}
