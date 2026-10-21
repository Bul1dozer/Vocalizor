export default function ConfigError() {
  return (
    <div role="alert" className="min-h-screen flex items-center justify-center bg-gray-950 text-white p-6">
      <div className="max-w-md rounded-2xl border border-red-500/30 bg-red-500/10 p-6 space-y-3">
        <h1 className="text-xl font-bold">Vocalizor is not configured</h1>
        <p className="text-sm text-gray-300">
          The Supabase connection settings are missing, so nothing can be saved. Copy <code>.env.example</code> to{' '}
          <code>.env.local</code>, set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>, then restart the dev server
          (or rebuild for production).
        </p>
      </div>
    </div>
  );
}
