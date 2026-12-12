<script setup>
import { ref } from 'vue';
import { useAuth, clearUser } from '@/workers/auth.js';
import { useRouter } from 'vue-router';

const router = useRouter();
const { user } = useAuth();
const signingOut = ref(false);
const signoutError = ref('');

// The login cookie is httpOnly, so only the server can clear it. Leave the page
// only once it has; otherwise the user would still be signed in.
async function signout() {
    signingOut.value = true;
    signoutError.value = '';
    try {
        const res = await fetch('/users/signout', { method: 'POST' });
        if (!res.ok) {
            signoutError.value = 'Could not sign out. Try again.';
            return;
        }
        clearUser();
        router.push('/signin');
    } catch (err) {
        console.log('Caught an error: ', err);
        signoutError.value = 'Cannot reach the server. Try again.';
    } finally {
        signingOut.value = false;
    }
}
</script>

<template>
    <header class="app-header">
        <nav class="nav">
            <RouterLink to="/home" class="brand">Home</RouterLink>

            <div class="links">
                <RouterLink v-if="user?.role === 'admin'" to="/settings" class="link">Settings</RouterLink>
                <span v-if="signoutError" class="error" role="alert">{{ signoutError }}</span>
                <button type="button" :disabled="signingOut" @click="signout">
                    {{ signingOut ? 'Signing out…' : 'Sign out' }}
                </button>
            </div>
        </nav>
    </header>
</template>

<style scoped>
.app-header {
    background: var(--surface);
    border-bottom: 1px solid var(--border);
    font-family: var(--font);
    color: var(--text);
}

.nav {
    max-width: var(--page-width);
    margin: 0 auto;
    padding: 14px 24px;
    box-sizing: border-box;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
}

.brand {
    font-size: 18px;
    font-weight: 650;
    color: var(--text);
    text-decoration: none;
}

.links {
    display: flex;
    align-items: center;
    gap: 16px;
}

.link {
    font-size: 15px;
    color: var(--text-muted);
    text-decoration: none;
}

.link:hover,
.brand:hover {
    text-decoration: underline;
}

.link.router-link-active {
    font-weight: 600;
    color: var(--text);
}

button {
    height: 36px;
    padding: 0 14px;
    font-size: 14px;
    font-weight: 500;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--text);
    cursor: pointer;
    font-family: inherit;
}

button:hover {
    background: var(--surface-sunken);
}

button:focus-visible {
    outline: none;
    border-color: var(--focus);
    box-shadow: var(--focus-ring);
}

button:disabled {
    opacity: 0.55;
    cursor: not-allowed;
}

.error {
    font-size: 14px;
    color: var(--danger);
}
</style>
