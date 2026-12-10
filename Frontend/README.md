
# Vamsha Vruksha Frontend

React and TypeScript web application for Vamsha Vruksha, integrated with the Node.js/Express API in `../Backend`. The frontend uses TanStack Start and TanStack Router, with file-based routes under `src/routes/`.

## Requirements

- Node.js and npm
- The Vamsha Vruksha backend running locally for authenticated and data-backed workflows

## Local setup

Run commands from the `Frontend` directory.

1. Install dependencies:

   ```powershell
   npm install
   ```

2. Copy `.env.example` to `.env` and confirm `VITE_API_BASE_URL` points to the backend API. The source-code fallback is `http://localhost:5000/api`.

3. Configure the backend `CLIENT_URL` to the exact frontend origin, including the development-server port, so credentialed CORS requests are accepted.

4. Start the development server:

   ```powershell
   npm run dev
   ```

Use the local URL printed by the development server.

## Backend integration

- The API base URL is configured by `VITE_API_BASE_URL`.
- The frontend API client sends requests with credentials so the browser can use the backend's HttpOnly authentication cookie.
- Admin and User profile/password operations use role-appropriate API endpoints.
- The frontend's cached session object is display state only; the backend authenticates and authorizes every protected request.
- Family and relationship information comes from backend APIs. Do not reintroduce mock authentication or mock family data as a substitute for the backend.

The backend's `CLIENT_URL` must match the frontend's actual origin. For example, `http://localhost:8080` and `http://localhost:5173` are different origins.

## Application routes

### Public routes

- `/` — Landing page
- `/about` — About
- `/contact` — Public contact form
- `/login` — Login
- `/signup` — Registration
- `/forgot-password` — Password recovery

### Authenticated routes

- `/app` — Application overview
- `/app/tree` — Family-tree visualization
- `/app/family-details` — Family details
- `/app/profile` — Profile management
- `/app/change-password` — Password management
- `/app/contact-messages` — Administrative contact-message inbox

The application also includes family, person, relationship, master-data, user and family-link administration screens. Backend authorization remains authoritative for protected operations.

## Available commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the development server |
| `npm test` | Run frontend Vitest tests |
| `npm run test:watch` | Run tests in watch mode |
| `npx tsc --noEmit` | Run TypeScript type checking |
| `npm run lint` | Run ESLint |
| `npm run build` | Create the production build |
| `npm run build:dev` | Create a development-mode build |
| `npm run preview` | Preview the production build |
| `npm run format` | Format files with Prettier (review the diff before accepting broad changes) |

## Security and development notes

- Do not store JWTs in localStorage or sessionStorage. Browser authentication uses an HttpOnly cookie set by the backend.
- Do not treat frontend route guards as a replacement for backend authorization.
- Keep backend secrets, database credentials and SMTP credentials out of frontend source and `VITE_*` variables.
- Inspect the matching backend route/controller/service before changing an API integration.
- Add regression tests when changing frontend behavior and preserve the existing test suite.
- Keep `.env`, generated build output, dependency folders and local logs out of distributable source archives.

Deployment and production configuration are separate from local development and testing.
