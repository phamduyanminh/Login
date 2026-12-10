/**
 * @file Input checks for the sign-up, sign-in and user management routes.
 */

import UserRole from "../models/userRole.js";

/**
 * Validates user input. Each check requires a string: the body is client JSON,
 * and a regex test would otherwise coerce arrays and numbers
 * (`["Abc123"]` passes as `"Abc123"`). Failures are logged, not thrown.
 */
class validCreateUserInput {
    /** A loose email shape: something@something.something, without spaces. */
    static VALLID_EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    /** At least 6 characters, with a lowercase letter, an uppercase letter and a digit. */
    static VALID_PASSWORD_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{6,}$/;

    /**
     * Checks that the username is a non-empty string shaped like an email.
     *
     * @param {*} email
     * @returns {boolean}
     */
    validUsernameInput (email) {
        if (typeof email !== 'string' || !email) {
            console.error('Username is required');
            return false;
        }
        
        if (!validCreateUserInput.VALLID_EMAIL_PATTERN.test(email)) {
            console.error('Invalid email pattern');
            return false;
        }
        return true;
    }

    /**
     * Checks that the password is a non-empty string matching
     * {@link validCreateUserInput.VALID_PASSWORD_PATTERN}.
     *
     * @param {*} password
     * @returns {boolean}
     */
    validPasswordInput (password) {
        if (typeof password !== 'string' || !password) {
            console.error('Password is required');
            return false;
        }
        
        if (!validCreateUserInput.VALID_PASSWORD_PATTERN.test(password)) {
            console.error('Invalid password pattern');
            return false;
        }
        return true;
    }

    /**
     * Checks that the role is one of {@link UserRole.values}.
     *
     * @param {*} role
     * @returns {boolean}
     */
    validRoleInput (role) {
        if (typeof role !== 'string' || !role) {
            console.error('User role is required');
            return false;
        }

        if (!UserRole.isValid(role)) {
            console.error('Invalid user role!');
            return false;
        }
        return true;
    }
}

export default validCreateUserInput;