<script setup>
import { ref, computed, onMounted } from 'vue';
import AppHeader from '@/components/AppHeader.vue';
import ChatPanel from '@/components/ChatPanel.vue';
import { useAuth } from '@/workers/auth.js';

const { user } = useAuth();
const isAdmin = computed(() => user.value?.role === 'admin');

const employees = ref([]);
const loading = ref(true);
const error = ref('');

const collapsed = ref({}); // { [department]: true }

// Inline edit state (admin only). One row is edited at a time.
const editingId = ref(null);
const draft = ref({});
const saving = ref(false);
const editError = ref('');
const savedId = ref(null);

// Add-employee state (admin only).
const adding = ref(false);
const newEmployee = ref({});
const addError = ref('');
const submitting = ref(false);

// Delete-employee state (admin only).
const deletingId = ref(null);
const deleting = ref(false);
const deleteError = ref('');
const deletingEmployee = computed(() =>
    employees.value.find((e) => e._id === deletingId.value)
);

const salaryFormat = new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 0
});

const departments = computed(() => {
    const groups = new Map();
    for (const e of employees.value) {
        if (!groups.has(e.department)) groups.set(e.department, []);
        groups.get(e.department).push(e);
    }
    return [...groups.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([name, list]) => ({
            name,
            employees: list.sort((a, b) => a.employeeId.localeCompare(b.employeeId))
        }));
});

const departmentNames = computed(() => departments.value.map((d) => d.name));

// Search box: matches ID, name, job title or department. While searching,
// every department with a match is shown open.
const query = ref('');
const searching = computed(() => query.value.trim() !== '');

const visibleDepartments = computed(() => {
    const q = query.value.trim().toLowerCase();
    if (!q) return departments.value;
    return departments.value
        .map((d) => ({
            name: d.name,
            employees: d.employees.filter((e) =>
                `${e.employeeId} ${e.firstName} ${e.lastName} ${e.jobTitle} ${e.department}`
                    .toLowerCase()
                    .includes(q)
            )
        }))
        .filter((d) => d.employees.length > 0);
});

const allCollapsed = computed(() =>
    departments.value.length > 0 && departments.value.every((d) => collapsed.value[d.name])
);

// Number of columns, for the department header row.
const columnCount = computed(() => 3 + (isAdmin.value ? 2 : 0));

function isOpen(name) {
    return searching.value || !collapsed.value[name];
}

function toggle(name) {
    collapsed.value = { ...collapsed.value, [name]: !collapsed.value[name] };
}

function toggleAll() {
    const collapse = !allCollapsed.value;
    collapsed.value = Object.fromEntries(departments.value.map((d) => [d.name, collapse]));
}

async function loadEmployees() {
    loading.value = true;
    error.value = '';
    try {
        const res = await fetch('/employees');
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            error.value = data.error || 'Could not load employees.';
            return;
        }
        employees.value = data.employees;
    } catch (err) {
        console.log('Caught an error: ', err);
        error.value = 'Could not reach the server.';
    } finally {
        loading.value = false;
    }
}

function startEdit(e) {
    editingId.value = e._id;
    editError.value = '';
    savedId.value = null;
    draft.value = {
        firstName: e.firstName,
        lastName: e.lastName,
        department: e.department,
        jobTitle: e.jobTitle,
        salary: e.salary
    };
}

function cancelEdit() {
    editingId.value = null;
    editError.value = '';
}

function nextEmployeeId() {
    const nums = employees.value
        .map((e) => e.employeeId)
        .filter((id) => /^E\d+$/.test(id))
        .map((id) => parseInt(id.slice(1), 10));
    return `E${String((nums.length ? Math.max(...nums) : 0) + 1).padStart(3, '0')}`;
}

function openAdd() {
    adding.value = true;
    addError.value = '';
    newEmployee.value = {
        employeeId: nextEmployeeId(),
        firstName: '',
        lastName: '',
        department: departmentNames.value[0] ?? '',
        jobTitle: '',
        salary: ''
    };
}

function cancelAdd() {
    adding.value = false;
    addError.value = '';
}

function validateEmployee() {
    const id = newEmployee.value.employeeId?.trim();
    const first = newEmployee.value.firstName?.trim();
    const last = newEmployee.value.lastName?.trim();
    const title = newEmployee.value.jobTitle?.trim();
    const dept = newEmployee.value.department;
    const salary = Number(newEmployee.value.salary);

    if (!id) return 'Employee ID is required.';
    if (!first || !last) return 'Name is required.';
    if (!title) return 'Job title is required.';
    if (!dept) return 'Department is required.';
    if (newEmployee.value.salary === '' || !Number.isFinite(salary) || salary < 0) {
        return 'Salary must be a number of 0 or more.';
    }
    return null;
}

async function submitAdd() {
    const error = validateEmployee();
    if (error) {
        addError.value = error;
        return;
    }

    const body = {
        employeeId: newEmployee.value.employeeId.trim(),
        firstName: newEmployee.value.firstName.trim(),
        lastName: newEmployee.value.lastName.trim(),
        department: newEmployee.value.department,
        jobTitle: newEmployee.value.jobTitle.trim(),
        salary: Number(newEmployee.value.salary)
    };

    submitting.value = true;
    addError.value = '';
    try {
        const res = await fetch('/employees', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            addError.value = data.error || 'Could not add the employee.';
            return;
        }
        employees.value.push(data.employee);
        collapsed.value = { ...collapsed.value, [data.employee.department]: false };
        adding.value = false;
    } catch (err) {
        console.log('Caught an error: ', err);
        addError.value = 'Could not reach the server.';
    } finally {
        submitting.value = false;
    }
}

async function saveEdit(e) {
    const body = {
        firstName: draft.value.firstName?.trim(),
        lastName: draft.value.lastName?.trim(),
        department: draft.value.department,
        jobTitle: draft.value.jobTitle?.trim(),
        salary: Number(draft.value.salary)
    };

    if (!body.firstName || !body.lastName || !body.jobTitle) {
        editError.value = 'Name and job title are required.';
        return;
    }
    if (draft.value.salary === '' || !Number.isFinite(body.salary) || body.salary < 0) {
        editError.value = 'Salary must be a number of 0 or more.';
        return;
    }

    saving.value = true;
    editError.value = '';
    try {
        const res = await fetch(`/employees/${e._id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            editError.value = data.error || 'Could not save the changes.';
            return;
        }
        Object.assign(e, data.employee);
        editingId.value = null;
        savedId.value = e._id;
        // Keep the employee visible if they moved to a collapsed department.
        collapsed.value = { ...collapsed.value, [e.department]: false };
    } catch (err) {
        console.log('Caught an error: ', err);
        editError.value = 'Could not reach the server.';
    } finally {
        saving.value = false;
    }
}

function confirmDelete(e) {
    deletingId.value = e._id;
    deleteError.value = '';
}

function cancelDelete() {
    deletingId.value = null;
    deleteError.value = '';
}

async function deleteEmployee() {
    const e = deletingEmployee.value;
    if (!e) return;

    deleting.value = true;
    deleteError.value = '';
    try {
        const res = await fetch(`/employees/${e._id}`, { method: 'DELETE' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            deleteError.value = data.error || 'Could not delete the employee.';
            return;
        }
        employees.value = employees.value.filter((x) => x._id !== e._id);
        deletingId.value = null;
    } catch (err) {
        console.log('Caught an error: ', err);
        deleteError.value = 'Could not reach the server.';
    } finally {
        deleting.value = false;
    }
}

onMounted(loadEmployees);
</script>

<template>
    <div class="layout">
        <AppHeader />

        <main class="content" :class="{ 'with-assistant': isAdmin }">
            <div class="page-head">
                <div>
                    <h1>Employees</h1>
                    <p v-if="!loading && !error" class="page-sub">
                        {{ employees.length }} {{ employees.length === 1 ? 'person' : 'people' }}
                        across {{ departments.length }} {{ departments.length === 1 ? 'department' : 'departments' }}
                    </p>
                </div>
                <button v-if="isAdmin" type="button" class="btn" :disabled="adding" @click="openAdd">
                    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
                        <path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" />
                    </svg>
                    Add employee
                </button>
            </div>

            <section class="card">
                <div v-if="!loading && !error && employees.length" class="toolbar">
                    <label class="search">
                        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                            <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" stroke-width="1.5" />
                            <path d="M10.5 10.5L14 14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                        </svg>
                        <input
                            v-model="query"
                            type="search"
                            class="search-input"
                            placeholder="Search by name, ID, job title or department"
                            aria-label="Search employees"
                        />
                    </label>
                    <button type="button" class="btn secondary" :disabled="searching" @click="toggleAll">
                        {{ allCollapsed ? 'Expand all' : 'Collapse all' }}
                    </button>
                </div>

                <form v-if="adding" class="add-form" @submit.prevent="submitAdd">
                    <h2 class="add-title">New employee</h2>
                    <div class="add-grid">
                        <label class="add-field">
                            <span class="add-label">Employee ID</span>
                            <input v-model="newEmployee.employeeId" type="text" maxlength="100" aria-label="Employee ID" />
                        </label>
                        <div class="add-field">
                            <span class="add-label">Name</span>
                            <div class="name-inputs">
                                <input v-model="newEmployee.firstName" type="text" maxlength="100" aria-label="First name" placeholder="First name" />
                                <input v-model="newEmployee.lastName" type="text" maxlength="100" aria-label="Last name" placeholder="Last name" />
                            </div>
                        </div>
                        <div class="add-field">
                            <span class="add-label">Job title &amp; department</span>
                            <div class="stack">
                                <input v-model="newEmployee.jobTitle" type="text" maxlength="100" aria-label="Job title" placeholder="Job title" />
                                <select v-model="newEmployee.department" aria-label="Department">
                                    <option v-for="name in departmentNames" :key="name" :value="name">{{ name }}</option>
                                </select>
                            </div>
                        </div>
                        <label class="add-field">
                            <span class="add-label">Salary</span>
                            <input v-model="newEmployee.salary" type="number" min="0" step="1000" aria-label="Salary" />
                        </label>
                    </div>
                    <p v-if="addError" class="error">{{ addError }}</p>
                    <div class="add-actions">
                        <button type="submit" class="btn" :disabled="submitting">{{ submitting ? 'Saving…' : 'Save' }}</button>
                        <button type="button" class="btn secondary" :disabled="submitting" @click="cancelAdd">Cancel</button>
                    </div>
                </form>

                <p v-if="loading" class="state muted">Loading employees…</p>
                <p v-else-if="error" class="state error">{{ error }}</p>
                <p v-else-if="employees.length === 0" class="state muted">No employees found.</p>
                <p v-else-if="visibleDepartments.length === 0" class="state muted">
                    No employees match “{{ query.trim() }}”.
                </p>

                <div v-else class="table-wrap">
                    <table>
                        <thead>
                            <tr>
                                <th class="id-col">ID</th>
                                <th>Name</th>
                                <th>Job title</th>
                                <th v-if="isAdmin" class="salary-col">Salary</th>
                                <th v-if="isAdmin" class="actions-col"><span class="visually-hidden">Actions</span></th>
                            </tr>
                        </thead>

                        <tbody v-for="dept in visibleDepartments" :key="dept.name">
                            <tr class="dept-row">
                                <td :colspan="columnCount">
                                    <button
                                        type="button"
                                        class="dept-toggle"
                                        :aria-expanded="isOpen(dept.name)"
                                        :disabled="searching"
                                        @click="toggle(dept.name)"
                                    >
                                        <svg
                                            class="chevron"
                                            :class="{ open: isOpen(dept.name) }"
                                            viewBox="0 0 16 16"
                                            width="14"
                                            height="14"
                                            aria-hidden="true"
                                        >
                                            <path d="M6 3l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
                                        </svg>
                                        <span class="dept-name">{{ dept.name }}</span>
                                        <span class="dept-count">{{ dept.employees.length }}</span>
                                    </button>
                                </td>
                            </tr>

                            <template v-if="isOpen(dept.name)">
                                <template v-for="e in dept.employees" :key="e._id">
                                    <!-- Edit mode (admin) -->
                                    <tr v-if="isAdmin && editingId === e._id" class="editing">
                                        <td class="id-col">{{ e.employeeId }}</td>
                                        <td>
                                            <div class="name-inputs">
                                                <input v-model="draft.firstName" type="text" maxlength="100" aria-label="First name" placeholder="First name" />
                                                <input v-model="draft.lastName" type="text" maxlength="100" aria-label="Last name" placeholder="Last name" />
                                            </div>
                                        </td>
                                        <td>
                                            <div class="stack">
                                                <input v-model="draft.jobTitle" type="text" maxlength="100" aria-label="Job title" placeholder="Job title" />
                                                <select v-model="draft.department" aria-label="Department">
                                                    <option v-for="name in departmentNames" :key="name" :value="name">{{ name }}</option>
                                                </select>
                                            </div>
                                        </td>
                                        <td class="salary-col">
                                            <input v-model="draft.salary" type="number" min="0" step="1000" aria-label="Salary" class="salary-input" @keyup.enter="saveEdit(e)" />
                                        </td>
                                        <td class="actions-col">
                                            <div class="edit-actions">
                                                <button type="button" class="btn" :disabled="saving" @click="saveEdit(e)">
                                                    {{ saving ? 'Saving…' : 'Save' }}
                                                </button>
                                                <button type="button" class="btn secondary" :disabled="saving" @click="cancelEdit">Cancel</button>
                                            </div>
                                        </td>
                                    </tr>
                                    <!-- View mode -->
                                    <tr v-else>
                                        <td class="id-col">{{ e.employeeId }}</td>
                                        <td class="name-col">{{ e.firstName }} {{ e.lastName }}</td>
                                        <td>{{ e.jobTitle }}</td>
                                        <td v-if="isAdmin" class="salary-col">{{ salaryFormat.format(e.salary) }}</td>
                                        <td v-if="isAdmin" class="actions-col">
                                            <span v-if="savedId === e._id" class="status saved">Saved</span>
                                            <button
                                                type="button"
                                                class="icon-btn"
                                                :disabled="saving"
                                                :title="`Edit ${e.firstName} ${e.lastName}`"
                                                :aria-label="`Edit ${e.firstName} ${e.lastName}`"
                                                @click="startEdit(e)"
                                            >
                                                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                                                    <path d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
                                                </svg>
                                            </button>
                                            <button
                                                type="button"
                                                class="icon-btn danger"
                                                :disabled="saving"
                                                :title="`Delete ${e.firstName} ${e.lastName}`"
                                                :aria-label="`Delete ${e.firstName} ${e.lastName}`"
                                                @click="confirmDelete(e)"
                                            >
                                                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                                                    <path d="M2.5 4h11" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                                                    <path d="M6.5 4V2.5h3V4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                                                    <path d="M4 4l.6 9a1 1 0 0 0 1 .9h4.8a1 1 0 0 0 1-.9L12 4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" />
                                                    <path d="M6.5 7v4M9.5 7v4" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
                                                </svg>
                                            </button>
                                        </td>
                                    </tr>

                                    <tr v-if="isAdmin && editingId === e._id && editError" class="editing">
                                        <td :colspan="columnCount"><p class="error">{{ editError }}</p></td>
                                    </tr>
                                </template>
                            </template>
                        </tbody>
                    </table>
                </div>
            </section>
        </main>

        <!-- Assistant (admin only). Reloads the table after a change made through it. -->
        <ChatPanel v-if="isAdmin" @employees-changed="loadEmployees" />

        <div v-if="deletingId" class="modal-overlay" @click.self="cancelDelete">
            <div class="modal" role="dialog" aria-modal="true" aria-labelledby="delete-title">
                <h3 id="delete-title" class="modal-title">Delete employee</h3>
                <p class="modal-text">
                    Are you sure you want to delete
                    <strong v-if="deletingEmployee">{{ deletingEmployee.firstName }} {{ deletingEmployee.lastName }}</strong>?
                    This action cannot be undone.
                </p>
                <p v-if="deleteError" class="error" role="alert">{{ deleteError }}</p>
                <div class="modal-actions">
                    <button type="button" class="btn secondary" :disabled="deleting" @click="cancelDelete">Cancel</button>
                    <button type="button" class="btn danger" :disabled="deleting" @click="deleteEmployee">
                        {{ deleting ? 'Deleting…' : 'Delete' }}
                    </button>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.layout {
    min-height: 100vh;
    background: var(--bg);
    font-family: var(--font);
    color: var(--text);
}

.content {
    max-width: var(--page-width);
    margin: 0 auto;
    padding: 32px 24px;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 20px;
}

/* Leaves room so the floating assistant button never covers the last table row. */
.content.with-assistant {
    padding-bottom: 96px;
}

/* Page heading */
.page-head {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
}

h1 {
    margin: 0;
    font-size: 26px;
    font-weight: 650;
    letter-spacing: -0.01em;
}

.page-sub {
    margin: 4px 0 0;
    font-size: 15px;
    color: var(--text-muted);
}

.card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-sm);
    overflow: hidden;
}

/* Search and expand/collapse */
.toolbar {
    padding: 16px 20px;
    display: flex;
    align-items: center;
    gap: 12px;
    border-bottom: 1px solid var(--border);
}

.search {
    position: relative;
    flex: 1;
    max-width: 420px;
    display: flex;
    align-items: center;
    color: var(--text-soft);
}

.search svg {
    position: absolute;
    left: 12px;
    pointer-events: none;
}

.search-input {
    padding-left: 38px;
}

/* Add form */
.add-form {
    padding: 20px 24px;
    border-bottom: 1px solid var(--border);
    background: var(--surface-muted);
    display: flex;
    flex-direction: column;
    gap: 16px;
}

.add-title {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
}

.add-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 16px 20px;
}

.add-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
}

.add-label {
    font-size: 13px;
    font-weight: 600;
    color: var(--text-muted);
}

.add-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
}

.state {
    padding: 48px 24px;
    text-align: center;
}

/* Table */
.table-wrap {
    /* Positioned so the visually hidden "Actions" label scrolls with the table.
       Otherwise it widens the page on a phone and pushes fixed elements off screen. */
    position: relative;
    overflow-x: auto;
}

table {
    width: 100%;
    border-collapse: collapse;
    font-size: 15px;
}

th,
td {
    padding: 14px 16px;
    text-align: left;
    border-bottom: 1px solid var(--border);
    vertical-align: middle;
}

th:first-child,
td:first-child {
    padding-left: 24px;
}

th:last-child,
td:last-child {
    padding-right: 24px;
}

th {
    padding-top: 12px;
    padding-bottom: 12px;
    font-size: 12px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.05em;
    color: var(--text-muted);
    background: var(--surface-muted);
}

tbody tr:not(.dept-row):not(.editing):hover {
    background: var(--surface-muted);
}

tbody:last-child tr:last-child td {
    border-bottom: none;
}

.id-col {
    width: 90px;
    color: var(--text-muted);
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}

.name-col {
    font-weight: 500;
}

.salary-col {
    width: 140px;
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
}

.actions-col {
    width: 190px;
    text-align: right;
    white-space: nowrap;
}

/* Department header rows */
.dept-row td {
    padding: 0;
    background: var(--surface-sunken);
}

.dept-toggle {
    width: 100%;
    padding: 12px 24px;
    display: flex;
    align-items: center;
    gap: 10px;
    border: none;
    background: none;
    color: inherit;
    font-family: inherit;
    font-size: 15px;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
}

.dept-toggle:hover:not(:disabled) {
    background: #eceef1;
}

.dept-toggle:disabled {
    cursor: default;
}

.dept-toggle:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: -2px;
}

.chevron {
    flex-shrink: 0;
    color: var(--text-muted);
    transition: transform 0.15s ease;
}

.chevron.open {
    transform: rotate(90deg);
}

.dept-count {
    min-width: 22px;
    padding: 2px 8px;
    box-sizing: border-box;
    font-size: 12px;
    font-weight: 500;
    text-align: center;
    border-radius: 999px;
    background: #e3e6ea;
    color: #4b5563;
}

/* Edit mode */
.editing {
    background: #f8faff;
}

.editing td {
    vertical-align: top;
}

.name-inputs,
.stack {
    display: flex;
    flex-direction: column;
    gap: 8px;
}

input,
select {
    width: 100%;
    min-width: 0;
    box-sizing: border-box;
    height: 40px;
    padding: 0 12px;
    font-size: 15px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius-sm);
    background: var(--surface);
    color: inherit;
    font-family: inherit;
    transition: border-color 0.12s ease, box-shadow 0.12s ease;
}

input:focus,
select:focus {
    outline: none;
    border-color: var(--focus);
    box-shadow: var(--focus-ring);
}

.salary-input {
    text-align: right;
}

.edit-actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
}

/* Buttons */
.btn {
    height: 40px;
    padding: 0 16px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    font-size: 15px;
    font-weight: 500;
    border: 1px solid var(--primary);
    border-radius: var(--radius);
    background: var(--primary);
    color: #fff;
    cursor: pointer;
    font-family: inherit;
    white-space: nowrap;
    transition: background-color 0.12s ease, border-color 0.12s ease;
}

.btn:hover {
    background: var(--primary-hover);
}

.btn:focus-visible {
    outline: none;
    box-shadow: var(--focus-ring);
    border-color: var(--focus);
}

.btn.secondary {
    background: var(--surface);
    color: var(--text);
    border-color: var(--border-strong);
}

.btn.secondary:hover {
    background: var(--surface-sunken);
}

.btn.danger {
    background: var(--danger);
    border-color: var(--danger);
}

.btn.danger:hover {
    background: var(--danger-hover);
}

.btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}

.icon-btn {
    width: 36px;
    height: 36px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    background: none;
    color: var(--text-muted);
    cursor: pointer;
    vertical-align: middle;
    transition: background-color 0.12s ease, color 0.12s ease;
}

.icon-btn + .icon-btn {
    margin-left: 4px;
}

.icon-btn:hover {
    border-color: var(--border);
    background: var(--surface-sunken);
    color: var(--text);
}

.icon-btn:focus-visible {
    outline: 2px solid var(--focus);
    outline-offset: 1px;
}

.icon-btn:disabled {
    opacity: 0.4;
    cursor: not-allowed;
}

.icon-btn.danger:hover {
    border-color: #f0c9c5;
    background: var(--danger-soft);
    color: var(--danger);
}

.status {
    margin-right: 10px;
    font-size: 14px;
}

.saved {
    color: var(--success);
}

.muted {
    margin: 0;
    font-size: 15px;
    color: var(--text-muted);
}

.error {
    margin: 0;
    font-size: 14px;
    color: var(--danger);
}

.visually-hidden {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
}

/* Delete confirmation modal */
.modal-overlay {
    position: fixed;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 16px;
    background: rgba(17, 24, 39, 0.45);
    z-index: 10;
}

.modal {
    width: 100%;
    max-width: 440px;
    padding: 28px;
    box-sizing: border-box;
    background: var(--surface);
    border-radius: var(--radius-lg);
    display: flex;
    flex-direction: column;
    gap: 16px;
    box-shadow: var(--shadow-lg);
}

.modal-title {
    margin: 0;
    font-size: 19px;
    font-weight: 600;
}

.modal-text {
    margin: 0;
    font-size: 15px;
    color: #374151;
    line-height: 1.55;
}

.modal-actions {
    margin-top: 4px;
    display: flex;
    justify-content: flex-end;
    gap: 8px;
}

@media (max-width: 640px) {
    .content {
        padding: 24px 16px;
    }

    .add-grid {
        grid-template-columns: 1fr;
    }

    .search {
        max-width: none;
    }
}

@media (prefers-reduced-motion: reduce) {
    .chevron,
    .btn,
    .icon-btn,
    input,
    select {
        transition: none;
    }
}
</style>
