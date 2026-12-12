<template>
  <RouterView />
</template>

<style>
/* Shared look for the signed-in pages: one font, one set of greys, one focus colour. */
:root {
  --font: system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;
  --page-width: 1200px;

  --bg: #f6f7f9;
  --surface: #fff;
  --surface-muted: #f9fafb;
  --surface-sunken: #f3f4f6;
  --border: #e5e7eb;
  --border-strong: #d1d5db;

  --text: #111827;
  --text-muted: #6b7280;
  --text-soft: #9ca3af;

  --primary: #1f2937;
  --primary-hover: #111827;
  --focus: #2563eb;
  --focus-ring: 0 0 0 3px rgba(37, 99, 235, 0.18);

  --danger: #c0392b;
  --danger-hover: #a12f23;
  --danger-soft: #fdf0ef;
  --success: #2e7d32;

  --radius-sm: 6px;
  --radius: 8px;
  --radius-lg: 12px;
  --shadow-sm: 0 1px 2px rgba(16, 24, 40, 0.05);
  --shadow-lg: 0 12px 32px rgba(16, 24, 40, 0.14), 0 2px 6px rgba(16, 24, 40, 0.06);
}

body {
  margin: 0;
  -webkit-font-smoothing: antialiased;
}
</style>
