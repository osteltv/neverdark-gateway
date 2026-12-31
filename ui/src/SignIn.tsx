import { api, setToken } from './api.ts';
import { Field, Form, useAction } from './components.tsx';

export function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const action = useAction();
  return (
    <div className="signin">
      <h1>Neverdark Gateway</h1>
      <p className="muted">
        Run <code>gateway dashboard</code> for a one-time sign-in link, or paste the admin token printed by <code>gateway token admin</code>.
      </p>
      <Form
        onSubmit={({ secret }) =>
          action.run(async () => {
            setToken(secret.trim());
            try {
              await api('status');
            } catch (e) {
              setToken('');
              throw e;
            }
            onSignedIn();
          })
        }
      >
        <Field label="Admin token">
          <input name="secret" type="password" required autoComplete="off" />
        </Field>
        <button disabled={action.busy}>Sign in</button>
      </Form>
      {action.notice}
    </div>
  );
}
