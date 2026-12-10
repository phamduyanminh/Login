/**
 * @file Account routes, mounted at /users: sign-up, sign-in, sign-out, the
 * current user, and user management for admins.
 */

import { Router } from 'express';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import User from '../models/user.model.js';
import UserRole from '../models/userRole.js';
import ValidCreateUserInput from '../utils/validCreateUserInput.js';
import { requireAuth, requireRole } from '../middleware/auth.js';

const router = Router();
const validator = new ValidCreateUserInput();
const jwt_secret = process.env.JWT_SECRET;

/** Options for the `token` cookie; clearing it needs the same options. */
const cookieOptions = {
    httpOnly: true,
    sameSite: 'lax', // CSRF protection
    secure: false,
    path: '/',
    maxAge: 24 * 60 * 60 * 1000 // 1 day
}

/** MongoDB error code for a duplicate key on a unique index. */
const DUPLICATE_KEY = 11000;

/**
 * Reads the email from a request body, trimmed and lowercased.
 * Express 5 leaves req.body undefined when no JSON body is sent, and a client
 * can send any JSON type, so only a string is treated as an email.
 *
 * @param {object} [body]
 * @returns {string} The email, or '' when there is none.
 */
function readEmail(body) {
    const value = body?.email;
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

/**
 * POST /users/signup
 * Creates an account. Body: `{ email, password, role }`.
 * Answers 201 with `{ _id, email, role }`, or 409 when the email is taken.
 */
router.post("/signup", async (req, res) => {
    const email = readEmail(req.body);
    const password = req.body?.password;
    const role = req.body?.role;

    const emailValid = validator.validUsernameInput(email);
    const passwordValid = validator.validPasswordInput(password);
    const roleValid = validator.validRoleInput(role);
    if (!emailValid || !passwordValid) {
        return res.status(400).json({error: 'Invalid input for email or password!'});
    }

    if (!roleValid) {
        return res.status(400).json({error: 'Invalid role!'});
    }

    try {
        const existingEmail = await User.findOne({email});
        if (existingEmail) {
            return res.status(409).json({error: 'Email is already existed!'});
        }
    
        const newUser = new User({email, password, role});
        await newUser.save();
        return res.status(201).json({
            _id: newUser._id,
            email: newUser.email,
            role: newUser.role
        });
    } catch (error) {
        // Two sign-ups with the same email can both pass the check above;
        // the unique index on email rejects the second one.
        if (error?.code === DUPLICATE_KEY) {
            return res.status(409).json({error: 'Email is already existed!'});
        }
        console.error('Sign-up error: ', error);
        return res.status(500).json({error: 'Could not sign up the account!'})
    }
});

/**
 * POST /users/signin
 * Checks the credentials and sets a one-day JWT in the httpOnly `token` cookie.
 * Body: `{ email, password }`.
 */
router.post("/signin", async (req, res) => {
    const email = readEmail(req.body);
    const password = req.body?.password;

    const emailValid = validator.validUsernameInput(email);
    const passwordValid = validator.validPasswordInput(password);
    if (!emailValid || !passwordValid) {
        return res.status(400).json({error: 'Invalid input for email or password!'});
    }

    try {
        const user = await User.findOne({email});
        if (!user){
            return res.status(401).json({ error: "Incorrect email!" });
        }

        const pwMatches = user.password == password;
        if (!pwMatches){
            return res.status(401).json({ error: "Incorrect password!" });
        }

        const token = jwt.sign(
            {userId: user._id, email: user.email, role: user.role},
            jwt_secret,
            {expiresIn: '1d'}
        );
        res.cookie('token', token, cookieOptions);

        return res.status(200).json({
            message: "Login successful",
            user: {email: user.email}
        });
    } catch (error) {
        console.error('Sign-in error: ', error);
        return res.status(500).json({ error: "Could not sign in!" });
    }
});

/**
 * GET /users/me
 * Returns the signed-in user. The role is read from the database, so a role
 * change shows up right away.
 */
router.get("/me", requireAuth, async (req, res) => {
    try {
        const user = await User.findById(req.user.userId).select('email role');
        if (!user) {
            return res.status(401).json({error: 'Not Authenticated'});
        }
        return res.json({user: {_id: user._id, email: user.email, role: user.role}});
    } catch (error) {
        console.error('Get current user error: ', error);
        return res.status(500).json({error: 'Could not load the current user!'});
    }
});

/**
 * GET /users (admin only)
 * Lists every user's email and role, sorted by email.
 */
router.get("/", requireRole(UserRole.ADMIN), async (req, res) => {
    try {
        const users = await User.find({}, 'email role').sort({email: 1});
        return res.json({users});
    } catch (error) {
        console.error('List users error: ', error);
        return res.status(500).json({error: 'Could not load users!'});
    }
});

/**
 * PATCH /users/:id/role (admin only)
 * Changes another user's role. Body: `{ role }`.
 */
router.patch("/:id/role", requireRole(UserRole.ADMIN), async (req, res) => {
    const {id} = req.params;
    const role = req.body?.role;

    if (!mongoose.isValidObjectId(id)) {
        return res.status(400).json({error: 'Invalid user id!'});
    }

    if (!validator.validRoleInput(role)) {
        return res.status(400).json({error: 'Invalid role!'});
    }

    // An admin cannot change their own role, so there is always at least one admin left.
    if (id === String(req.user.userId)) {
        return res.status(400).json({error: 'You cannot change your own role!'});
    }

    try {
        const user = await User.findByIdAndUpdate(
            id,
            {role},
            {returnDocument: 'after', runValidators: true, projection: 'email role'}
        );
        if (!user) {
            return res.status(404).json({error: 'User not found!'});
        }
        return res.json({user});
    } catch (error) {
        console.error('Update role error: ', error);
        return res.status(500).json({error: 'Could not update the role!'});
    }
});

/**
 * DELETE /users (admin only)
 * Deletes another user by email. Body: `{ email }`. The email is sent in the
 * body so it stays out of URLs and logs.
 */
router.delete("/", requireRole(UserRole.ADMIN), async (req, res) => {
    const email = readEmail(req.body);
    if (!validator.validUsernameInput(email)) {
        return res.status(400).json({error: 'Invalid email!'});
    }

    // An admin cannot delete their own account, so there is always at least one admin left.
    if (email === req.user.email) {
        return res.status(400).json({error: 'You cannot delete your own account!'});
    }

    try {
        const deleted = await User.findOneAndDelete({email});
        if (!deleted) {
            return res.status(404).json({error: 'User not found!'});
        }
        return res.json({message: 'User deleted', user: {email: deleted.email}});
    } catch (error) {
        console.error('Delete user error: ', error);
        return res.status(500).json({error: 'Could not delete the user!'});
    }
});

/**
 * POST /users/signout
 * Signs out by clearing the `token` cookie.
 */
router.post("/signout", (req, res) => {
    res.clearCookie('token', cookieOptions);
    res.status(200).json({message: "Signed out"});
});

export default router;

