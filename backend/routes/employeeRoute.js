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

// GET all employees (only admin can see salary)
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

// POST an employee (admin only)
router.post("/", requireRole(UserRole.ADMIN), async (req, res) => {
    const result = await createEmployee(req.body);
    if (!result.ok) return res.status(result.status).json({error: result.error});
    return res.status(201).json({employee: result.employee});
});

// PATCH an employee (admin only)
router.patch("/:id", requireRole(UserRole.ADMIN), async (req, res) => {
    const result = await updateEmployee(req.params.id, req.body);
    if (!result.ok) return res.status(result.status).json({error: result.error});
    return res.json({employee: result.employee});
});

// DELETE an employee by ID (admin only)
router.delete("/:id", requireRole(UserRole.ADMIN), async (req, res) => {
    const result = await deleteEmployee(req.params.id);
    if (!result.ok) return res.status(result.status).json({error: result.error});
    return res.json({message: 'Employee deleted successfully!', deletedEmployee: result.employee});
});

export default router;
