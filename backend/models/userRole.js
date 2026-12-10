/**
 * @file The roles a user account can have.
 */

/**
 * Enumeration of user roles. The class is frozen and only has static members.
 */
class UserRole {
    /** Full access, including salaries and user management. */
    static ADMIN = "admin";
    /** Read-only access to the employee list, without salaries. */
    static USER = "user";

    /**
     * Lists every role.
     *
     * @returns {string[]}
     */
    static values() {
        return [this.ADMIN, this.USER];
    }

    /**
     * Checks whether a value is one of the roles.
     *
     * @param {*} value
     * @returns {boolean}
     */
    static isValid(value) {
        return this.values().includes(value);
    }
}

Object.freeze(UserRole);
export default UserRole;