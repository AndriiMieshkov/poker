<template>
  <AuthForm title="Create an account" submit-label="Register" :fields="fields" :action="auth.register">
    <template #footer>
      Already registered? <RouterLink :to="{ name: 'sign-in', query: $route.query }">Sign in</RouterLink>
    </template>
  </AuthForm>
</template>

<script setup>
import AuthForm from '@/components/AuthForm.vue';
import { useAuth } from '@/stores/auth';

const auth = useAuth();
const fields = [
  { name: 'nickname', label: 'Nickname', autocomplete: 'username' },
  { name: 'email', label: 'Email', type: 'email', autocomplete: 'email' },
  { name: 'password', label: 'Password', type: 'password', autocomplete: 'new-password' },
];
</script>
