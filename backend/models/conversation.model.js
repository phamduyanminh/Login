/**
 * @file Mongoose model for one admin's chat with the assistant.
 * `messages` holds Gemini Content objects (`{ role: 'user' | 'model', parts: [...] }`).
 */

import mongoose from 'mongoose';

/**
 * Lifetime of a conversation, in seconds. MongoDB deletes a conversation this
 * long after it was created (`createdAt`), however recently it was used. Its
 * background job runs about once a minute, so a document can outlive this by
 * a little.
 *
 * @type {number}
 */
export const CONVERSATION_TTL_SECONDS = 2 * 24 * 60 * 60;

const conversationSchema = new mongoose.Schema({
    userId: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
        index: true
    },
    messages: {
        type: [mongoose.Schema.Types.Mixed],
        default: []
    },
    // Number of saved user messages; the route stops a conversation at MAX_USER_TURNS.
    userTurns: {
        type: Number,
        default: 0
    }
}, {
    timestamps: true,
    // Keep empty objects such as functionCall.args = {} instead of dropping them.
    minimize: false
});

// TTL index. Mongoose creates it at startup but never changes an existing one:
// to change the lifetime later, update the index with the collMod command
// (or drop it and restart), otherwise index creation at startup fails.
conversationSchema.index({ createdAt: 1 }, { expireAfterSeconds: CONVERSATION_TTL_SECONDS });

export default mongoose.model('Conversation', conversationSchema);
