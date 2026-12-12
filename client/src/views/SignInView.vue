<template>
  <AuthForm title="Sign in" submit-label="Sign in" :fields="fields" :action="auth.login">
    <template #footer>
      No account yet? <RouterLink :to="{ name: 'register', query: $route.query }">Register</RouterLink>
    </template>
  </AuthForm>
</template>

<script setup>
import AuthForm from '@/components/AuthForm.vue';
import { useAuth } from '@/stores/auth';

const auth = useAuth();
const fields = [
  { name: 'email', label: 'Email', type: 'email', autocomplete: 'email' },
  { name: 'password', label: 'Password', type: 'password', autocomplete: 'current-password' },
];
</script>
