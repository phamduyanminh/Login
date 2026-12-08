// The tools the assistant can call.
//
// buildTools is called once per request, so each turn gets its own closure
// (Task 5 keeps a per-turn proposal counter in it). It returns:
//   declarations: FunctionDeclaration[] sent to Gemini
//   execute(name, args): runs one tool and resolves to the result that goes
//     back to the model as the function response. Expected failures resolve to
//     { ok: false, error }; only an unexpected failure (the database is down)
//     throws, which fails the whole turn with a 502 and saves nothing.
//
// The declared schemas are a hint to the model, not a guarantee, so every tool
// checks the shape of its input itself before doing any work.

import { searchEmployees, listDepartments, toEmployeeView } from '../services/employeeService.js';

export const UNKNOWN_TOOL = 'Unknown tool.';
export const INVALID_INPUT = 'Invalid tool input.';

function isPlainObject(value) {
    if (value === null || typeof value !== 'object') return false;
    const proto = Object.getPrototypeOf(value);
    return proto === Object.prototype || proto === null;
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

const TOOLS = [searchEmployeesTool];


export function buildTools({ userId, conversationId }) {
    const byName = new Map(TOOLS.map((tool) => [tool.declaration.name, tool]));

    return {
        declarations: TOOLS.map((tool) => tool.declaration),

        async execute(name, args) {
            const tool = byName.get(name);
            if (!tool) return { ok: false, error: UNKNOWN_TOOL };
            if (!isPlainObject(args)) return { ok: false, error: INVALID_INPUT };
            return tool.execute(args);
        }
    };
}
