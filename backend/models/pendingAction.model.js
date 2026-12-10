/**
 * @file Mongoose model for a change the assistant proposed, waiting for the
 * admin to confirm or cancel it. Nothing here changes employee data.
 *
 * Documents are kept, with no TTL index: they are the audit trail of every
 * chat-initiated change, and outlive the conversation they came from.
 */

import mongoose from 'mongoose';

/** The kinds of change a proposal can make. */
export const ACTION_TYPES = ['create', 'update', 'delete'];

/**
 * The stored states of a proposal. 'executing' is internal (a confirm is
 * running) and is shown to clients as 'pending'.
 */
export const ACTION_STATUSES = ['pending', 'executing', 'confirmed', 'cancelled', 'failed'];

const pendingActionSchema = new mongoose.Schema({
    // The admin who was chatting.
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    conversationId: {
        type: mongoose.Schema.Types.ObjectId,
        required: true,
        index: true
    },
    type: {
        type: String,
        enum: ACTION_TYPES,
        required: true
    },
    // The employee's _id; null for create.
    targetId: {
        type: mongoose.Schema.Types.ObjectId,
        default: null
    },
    // create: the five fields. update: only the changed fields. delete: {}.
    payload: {
        type: mongoose.Schema.Types.Mixed,
        default: {}
    },
    // The EmployeeView at proposal time; null for create.
    before: {
        type: mongoose.Schema.Types.Mixed,
        default: null
    },
    status: {
        type: String,
        enum: ACTION_STATUSES,
        default: 'pending'
    },
    error: {
        type: String,
        default: null
    },
    // The employee's _id after a confirmed create.
    resultId: {
        type: mongoose.Schema.Types.ObjectId,
        default: null
    },
    expiresAt: {
        type: Date,
        required: true
    }
}, {
    timestamps: true,
    // Keep an empty payload ({}) instead of dropping it.
    minimize: false
});

export default mongoose.model('PendingAction', pendingActionSchema);
