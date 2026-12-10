/**
 * @file Assistant routes, mounted at /chat: send a message, and confirm or
 * cancel the proposals the assistant made. All are admin only.
 */

import { Router } from 'express';
import mongoose from 'mongoose';
import Conversation from '../models/conversation.model.js';
import UserRole from '../models/userRole.js';
import { requireRole } from '../middleware/auth.js';
import { getChatModel, isScriptedMode } from '../chat/model.js';
import { runChatTurn } from '../chat/agent.js';
import { buildTools } from '../chat/tools.js';
import {
    actionViews,
    cancelAction,
    confirmAction,
    failUnshownActions,
    proposalSummary
} from '../chat/proposals.js';

const router = Router();

/** Longest message accepted, in characters, after trimming. */
export const MAX_MESSAGE_LENGTH = 2000;
/** User messages a conversation can hold before the admin must start a new chat. */
export const MAX_USER_TURNS = 40;
/** A MongoDB ObjectId as a 24-character hex string. */
const OBJECT_ID = /^[0-9a-f]{24}$/i;

/**
 * POST /chat (admin only)
 * Runs one assistant turn and saves it to the conversation.
 * Body: `{ message: string, conversationId?: string }`; leave out
 * conversationId to start a new conversation.
 * Answers 200 with `{ conversationId, reply, actions: ActionView[] }`, or 502
 * when the model fails (nothing is saved).
 */
router.post("/", requireRole(UserRole.ADMIN), async (req, res) => {
    const body = req.body ?? {};

    if (typeof body.message !== 'string' || body.message.trim() === '') {
        return res.status(400).json({ error: 'Message is required!' });
    }
    const message = body.message.trim();
    if (message.length > MAX_MESSAGE_LENGTH) {
        return res.status(400).json({ error: `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer!` });
    }

    const conversationId = body.conversationId ?? null;
    if (conversationId !== null && (typeof conversationId !== 'string' || !OBJECT_ID.test(conversationId))) {
        return res.status(400).json({ error: 'Invalid conversation id!' });
    }

    const model = getChatModel();
    if (!model) {
        return res.status(503).json({ error: 'The assistant is not configured.' });
    }

    let conversation = { messages: [], userTurns: 0 };
    if (conversationId) {
        // Another admin's conversation looks exactly like a missing one.
        conversation = await Conversation.findOne({ _id: conversationId, userId: req.user.userId }).lean();
        if (!conversation) {
            return res.status(404).json({ error: 'Conversation not found!' });
        }
        if (conversation.userTurns >= MAX_USER_TURNS) {
            return res.status(409).json({ error: 'This conversation is too long. Start a new chat.' });
        }
    }

    // A new conversation gets its id now, so the tools can record it, but its
    // document is only created once the turn succeeds.
    const savedId = conversationId ?? new mongoose.Types.ObjectId().toString();
    const userId = req.user.userId;
    const tools = buildTools({ userId, conversationId: savedId });
    const proposals = conversationId ? await proposalSummary({ conversationId, userId }) : [];

    // Proposals made by a turn whose cards never reach the panel can never be
    // confirmed: mark them failed. Errors here must not hide the original one.
    const failProposals = () => failUnshownActions({ actionIds: tools.createdActionIds, userId })
        .catch((error) => console.error('Could not mark proposals failed: ', error.message));

    let turn;
    try {
        turn = await runChatTurn({ model, tools, user: req.user, conversation, message, proposals });
    } catch (error) {
        // Nothing is saved, so the next message continues from the last good state.
        // Log the status and message only: never the request, which holds the history.
        console.error('Chat turn error: ', error.status ?? '', error.message);
        await failProposals();
        return res.status(502).json({ error: 'The assistant is unavailable right now. Try again.' });
    }

    // Save only after the turn succeeded. A new conversation is created here,
    // so a failed first message leaves nothing behind.
    let actions;
    try {
        if (conversationId) {
            await Conversation.updateOne(
                { _id: conversationId, userId },
                { $push: { messages: { $each: turn.newMessages } }, $inc: { userTurns: 1 } }
            );
        } else {
            await Conversation.create({
                _id: savedId,
                userId,
                messages: turn.newMessages,
                userTurns: 1
            });
        }
        actions = await actionViews({ actionIds: turn.actionIds, userId });
    } catch (error) {
        await failProposals();
        throw error; // the last-resort handler answers 500
    }

    const response = { conversationId: savedId, reply: turn.reply, actions };
    if (isScriptedMode()) response.debugToolResults = turn.toolResults;
    return res.json(response);
});

/**
 * Builds the handler for confirming or cancelling a proposal. requireRole
 * re-reads the role from the database, so an admin whose role was revoked is
 * refused here too.
 *
 * @param {typeof confirmAction | typeof cancelAction} resolve
 * @returns {import('express').RequestHandler} Answers with the result minus `ok`,
 *     or with the result's status and error.
 */
function resolveAction(resolve) {
    return async (req, res) => {
        if (!OBJECT_ID.test(req.params.id)) {
            return res.status(400).json({ error: 'Invalid action id!' });
        }
        const result = await resolve({ actionId: req.params.id, userId: req.user.userId });
        if (!result.ok) return res.status(result.status).json({ error: result.error });
        const { ok: _ok, ...body } = result;
        return res.json(body);
    };
}

/**
 * POST /chat/actions/:id/confirm (admin only)
 * The only place a chat proposal changes employee data.
 * Answers 200 with `{ action, employee }`; for a delete, employee is the deleted record.
 */
router.post('/actions/:id/confirm', requireRole(UserRole.ADMIN), resolveAction(confirmAction));

/**
 * POST /chat/actions/:id/cancel (admin only)
 * Answers 200 with `{ action }`, its status 'cancelled'.
 */
router.post('/actions/:id/cancel', requireRole(UserRole.ADMIN), resolveAction(cancelAction));

export default router;
