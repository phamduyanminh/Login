/**
 * @file Employee routes, mounted at /employees. The rules themselves live in
 * the employee service.
 */

import { Router } from 'express';
import Employee from '../models/employee.model.js';
import UserRole from '../models/userRole.js';
import { loadCurrentRole, requireRole } from '../middleware/auth.js';
import {
    PUBLIC_FIELDS,
    ADMIN_FIELDS,
    createEmployee,
    updateEmployee,
    deleteEmployee
} from '../services/employeeService.js';

const router = Router();

/**
 * GET /employees
 * Lists every employee, sorted by department then employeeId. Any signed-in
 * user can call it; only admins see salaries.
 */
router.get("/", loadCurrentRole, async (req, res) => {
    const fields = req.user.role === UserRole.ADMIN ? ADMIN_FIELDS : PUBLIC_FIELDS;
    try {
        const employees = await Employee.find({}, fields).sort({department: 1, employeeId: 1});
        return res.json({employees});
    } catch (error) {
        console.error('List employees error: ', error);
        return res.status(500).json({error: 'Could not load employees!'});
    }
});

/**
 * POST /employees (admin only)
 * Creates an employee. Answers 201 with `{ employee }`.
 */
router.post("/", requireRole(UserRole.ADMIN), async (req, res) => {
    const result = await createEmployee(req.body);
    if (!result.ok) return res.status(result.status).json({error: result.error});
    return res.status(201).json({employee: result.employee});
});

/**
 * PATCH /employees/:id (admin only)
 * Replaces the five editable fields of an employee; all are required.
 * Answers 200 with `{ employee }`.
 */
router.patch("/:id", requireRole(UserRole.ADMIN), async (req, res) => {
    const result = await updateEmployee(req.params.id, req.body);
    if (!result.ok) return res.status(result.status).json({error: result.error});
    return res.json({employee: result.employee});
});

/**
 * DELETE /employees/:id (admin only)
 * Deletes an employee by MongoDB _id. Answers 200 with the deleted record.
 */
router.delete("/:id", requireRole(UserRole.ADMIN), async (req, res) => {
    const result = await deleteEmployee(req.params.id);
    if (!result.ok) return res.status(result.status).json({error: result.error});
    return res.json({message: 'Employee deleted successfully!', deletedEmployee: result.employee});
});

export default router;
