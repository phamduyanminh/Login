/**
 * @file Express middleware for authentication (JWT in the `token` cookie) and
 * role-based access control.
 */

import jwt from 'jsonwebtoken';
import User from '../models/user.model.js';

const jwt_secret = process.env.JWT_SECRET;

/**
 * Verifies the JWT in the `token` cookie and stores its payload on `req.user`.
 * Answers 401 when the cookie is missing, invalid or expired.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export function requireAuth (req, res, next) {
    const token = req.cookies?.token;
    if (!token) return res.status(401).json({error: 'Not Authenticated'});
    try {
        req.user = jwt.verify(token, jwt_secret);
        next();
    } catch {
        return res.status(401).json({error: 'Invalid or expired token'});
    }
}

/**
 * Authenticates the request, then sets `req.user.role` to the role stored in
 * the database rather than the one in the token, so a role change takes effect
 * immediately instead of at the next sign-in.
 * Answers 401 when the user no longer exists and 500 when the lookup fails.
 *
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @param {import('express').NextFunction} next
 */
export function loadCurrentRole (req, res, next) {
    requireAuth (req, res, async () => {
        try {
            const currentUser = await User.findById(req.user.userId).select('role');
            if (!currentUser) {
                return res.status(401).json({error: 'Not Authenticated'});
            }
            req.user.role = currentUser.role;
            next();
        } catch (error) {
            console.error('Role check error: ', error);
            return res.status(500).json({error: 'Could not verify permissions!'});
        }
    });
}

/**
 * Creates middleware that allows only users whose current role (read from the
 * database by {@link loadCurrentRole}) is one of `allowedRoles`.
 * Answers 403 for any other role.
 *
 * @param {...string} allowedRoles - Roles from {@link UserRole}.
 * @returns {import('express').RequestHandler}
 */
export function requireRole (...allowedRoles) {
    return (req, res, next) => {
        loadCurrentRole (req, res, () => {
            if (!allowedRoles.includes(req.user.role)) {
                return res.status(403).json({error: 'Forbidden'});
            }
            next();
        });
    };
}
