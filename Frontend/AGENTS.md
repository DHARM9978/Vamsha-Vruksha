
<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

# Frontend engineering guidance

## Product and architecture

- Vamsha Vruksha is a React and TypeScript frontend integrated with the Node.js/Express backend in `../Backend`. It is not a frontend-only prototype and must not be converted back to mock authentication or mock family data.
- The application uses TanStack Start and TanStack Router with file-based routes in `src/routes/`. Follow the existing route and layout conventions when adding pages.
- Reusable UI components live in `src/components/`; API communication belongs in `src/lib/api-client.ts` and the existing service modules in `src/services/`.
- The family tree uses Cytoscape. Preserve the existing lazy-loading and cleanup behavior when changing tree visualization code.
- Backend route and response contracts are authoritative. Before changing a request, inspect the matching backend route, controller, service, validator and database migration as applicable.

## Authentication and authorization

- Browser authentication is carried by the backend-issued HttpOnly cookie. Never read, persist or create a JWT in localStorage or sessionStorage.
- The frontend may cache the non-secret session/profile display object under its existing session key. This cached object is not proof of authentication.
- The shared API client sends credentialed requests. Preserve its cookie, error-handling and API-base-URL behavior.
- Admin and User operations may use different API endpoints. Select endpoints from the authenticated role where the existing service/page contract requires it; do not route Admin profile or password changes through User-only endpoints.
- Frontend route guards and hidden navigation items improve UX but are not security controls. Keep authorization checks in the backend.
- Do not weaken family-level access checks or derive authorization from client-supplied family/person IDs.

## Environment and local development

- Copy `.env.example` to `.env` and set `VITE_API_BASE_URL` to the backend API base URL. The source fallback is `http://localhost:5000/api`.
- Configure the backend's `CLIENT_URL` to the exact frontend origin (including its port) so credentialed CORS requests are allowed.
- Never put database credentials, SMTP passwords, JWT secrets or OTP secrets in frontend environment variables. Only `VITE_*` values are exposed to the browser bundle.

## Verification commands

Run commands from the `Frontend` directory:

```powershell
npm test
npx tsc --noEmit
npm run lint
npm run build
```

- Add or update Vitest tests for changed UI, service and routing behavior.
- Preserve the existing test suite; do not delete tests merely to make a command pass.
- Treat Prettier-only findings separately from functional ESLint findings. Avoid mass-formatting unrelated files during a focused defect fix.
- Run the production build after route, API-client, environment or bundler configuration changes.

## Change discipline

- Inspect existing code and API contracts before editing. Do not invent routes, response fields, database columns or dependencies.
- Prefer the smallest safe change that preserves current application behavior and security checks.
- Do not introduce demo authentication, client-side family-data substitutes or hard-coded credentials.
- Do not include `.env` files, secrets, `node_modules`, generated build output or local logs in a distributable source archive.
- Do not perform deployment, production database operations, destructive SQL or irreversible cleanup without explicit approval.
