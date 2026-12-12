<template>
  <div class="container narrow">
    <form class="card" novalidate @submit.prevent="submit">
      <h1>{{ title }}</h1>
      <div v-if="error" class="error-banner" role="alert">{{ error }}</div>

      <div v-for="field in fields" :key="field.name" class="field">
        <label :for="field.name">{{ field.label }}</label>
        <input
          :id="field.name"
          v-model="values[field.name]"
          class="input"
          :type="field.type ?? 'text'"
          :autocomplete="field.autocomplete"
          required
        />
        <span v-if="fieldErrors[field.name]" class="field-error">{{ field.label }} {{ fieldErrors[field.name] }}</span>
      </div>

      <button class="btn btn-primary full" type="submit" :disabled="loading">
        {{ loading ? 'Please wait…' : submitLabel }}
      </button>
      <p class="muted footer"><slot name="footer" /></p>
    </form>
  </div>
</template>

<script setup>
import { reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';

const props = defineProps({
  title: { type: String, required: true },
  submitLabel: { type: String, required: true },
  fields: { type: Array, required: true },
  /** async (values) => void — throws ApiError on failure */
  action: { type: Function, required: true },
});

const route = useRoute();
const router = useRouter();
const values = reactive(Object.fromEntries(props.fields.map((f) => [f.name, ''])));
const fieldErrors = ref({});
const error = ref(null);
const loading = ref(false);

async function submit() {
  loading.value = true;
  error.value = null;
  fieldErrors.value = {};
  try {
    await props.action({ ...values });
    router.push(typeof route.query.redirect === 'string' ? route.query.redirect : '/');
  } catch (err) {
    fieldErrors.value = err.details ?? {};
    error.value = err.details ? null : err.message;
  } finally {
    loading.value = false;
  }
}
</script>

<style scoped>
.narrow { max-width: 420px; }
.full { width: 100%; margin-top: 4px; }
.footer { text-align: center; margin: 16px 0 0; }
</style>
