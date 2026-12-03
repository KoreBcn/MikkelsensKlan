'use strict';

// Ideas with the most votes come first; ties are ranked equally and ordered by age (oldest first).
function rankIdeas(ideas, votes) {
    const counts = new Map();
    for (const vote of votes) counts.set(vote.idea_id, (counts.get(vote.idea_id) || 0) + 1);
    const sorted = ideas
        .map(idea => ({ ...idea, voteCount: counts.get(idea.id) || 0 }))
        .sort((a, b) => b.voteCount - a.voteCount || String(a.insert_time).localeCompare(String(b.insert_time)));
    let rank = 0;
    return sorted.map((idea, index) => {
        if (index === 0 || idea.voteCount !== sorted[index - 1].voteCount) rank = index + 1;
        return { ...idea, rank };
    });
}

function voterNames(votes, ideaId) {
    return votes.filter(vote => vote.idea_id === ideaId).map(vote => vote.voter_name);
}

function formatVoters(votes, ideaId) {
    const names = voterNames(votes, ideaId);
    return names.length ? `Voted by: ${names.join(', ')}` : 'No votes yet';
}

// Local "YYYY-MM-DD HH:mm" for a timestamp from the database.
function formatDateTime(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatBudget(value) {
    if (value === null || value === undefined || value === '') return '';
    return Number(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

const IDEA_STATUSES = ['Idea', 'Planning', 'Approved', 'Implementing', 'Done'];

// Turns raw form text into database values, or returns { error }.
function parseIdeaForm({ title, comments, budget, startDate, timeRequired, status }) {
    const cleanStatus = String(status || 'Idea');
    if (!IDEA_STATUSES.includes(cleanStatus)) return { error: 'Choose a valid status.' };
    const cleanTitle = String(title || '').trim();
    if (!cleanTitle) return { error: 'A title is required.' };
    if (cleanTitle.length > 120) return { error: 'The title can have at most 120 characters.' };

    const budgetText = String(budget || '').trim().replace(',', '.');
    let estimatedBudget = null;
    if (budgetText) {
        estimatedBudget = Number(budgetText);
        if (!Number.isFinite(estimatedBudget) || estimatedBudget < 0) return { error: 'The budget must be a positive number.' };
    }

    const start = String(startDate || '').trim();
    if (start && !isValidIsoDate(start)) return { error: 'Use the start date in YYYY-MM-DD format.' };

    return {
        value: {
            title: cleanTitle,
            comments: String(comments || '').trim(),
            estimated_budget: estimatedBudget,
            estimated_start_date: start || null,
            time_required: String(timeRequired || '').trim(),
            status: cleanStatus,
        },
    };
}

if (typeof module !== 'undefined') {
    const { isValidIsoDate: validator } = require('./calendar-utils.js');
    global.isValidIsoDate = validator;
    module.exports = { rankIdeas, voterNames, formatVoters, formatDateTime, formatBudget, parseIdeaForm, IDEA_STATUSES };
}
