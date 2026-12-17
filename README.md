# DevGuide AI

Type the name of a technology and get a structured learning guide built from its **official documentation**, with every statement linked to its source. Then ask questions about it in a chat, edit the guide, ask the agent to add a section, go back to an older version, and save it as a PDF.

> Status: milestones M0 to M10 are done. See [What is built](#what-is-built) and [What is not built yet](#what-is-not-built-yet).

## What it does

1. **Search** a technology (for example `zod` or `next js`). If a guide already exists you open it. If not, an agent writes one while you watch the progress. If the name could mean several things, you choose one.
2. **Read** a guide with seven standard sections, numbered citations and a list of sources. A section that could not be fully checked against its sources is marked "needs review".
3. **Ask** a question in the chat next to the guide. It answers from the guide and the stored documentation. If that is not enough it looks at Context7 and the official docs live, and it says "not covered" instead of guessing. Every answer shows where it came from.
4. **Edit** the guide. The first edit makes your own copy; the shared guide is never changed. Every save is a new version, and you can open or restore any older one.
5. **Ask the agent to add a section** ("add a section on streaming"). It researches the official docs, writes and checks the section, and shows it to you in full. Nothing changes until you press Accept. On a "not covered" chat answer, a **Research and add to guide** button opens the same box with your question filled in.
6. **Download** the guide as a PDF.

## How it works

Three LangGraph graphs do the work. They are plain TypeScript functions wired together with dependencies passed in, so unit tests run with no network and no database. The edit graph reuses the generation nodes.

**Guide generation** (`src/lib/agents/generate`)

```text
identify -> discoverDocs -> planOutline -> writeSection x7 (parallel) -> checkSections -> assembleGuide
   |                                                                          |
askUser / applyChoice (waits for a person)                       rewriteSection (at most 2 times each)
```

- `identify` searches the web with Tavily and picks the official site. The model points at a result number and never writes a URL.
- `discoverDocs` lists the documentation pages: `llms.txt`, then the sitemap, then a link crawl (up to 500 pages).
- `planOutline` matches pages to seven fixed sections; code then repairs the plan so it is always valid.
- `writeSection` runs once per section, all at the same time. Code-heavy sections also get snippets from Context7 (MCP). Pages and snippets are saved to the knowledge base.
- `checkSections` is rule based, not a model: it looks for missing or unknown citations, uncited explanatory paragraphs and code names that are not in the sources. Failing sections are rewritten up to twice, then kept and flagged.
- A budget limits each run to 60 steps, 40 page fetches and 10 minutes. State is saved in Postgres after every step, so a run can wait for a person and be resumed.

**Chat** (`src/lib/agents/chat`)

```text
understand -> cacheLookup -> retrieve -> gradeChunks --GOOD--> answer
                                              |
                                      PARTIAL / BAD
                                              v
                         context7 + liveFetch -> mergeAndRerank -> regrade -> answer
```

- `retrieve` is hybrid search: pgvector (HNSW) and Postgres full-text, merged with Reciprocal Rank Fusion, then reranked by a small model. The best 5 chunks are kept.
- Outside lookups happen at most once per question. What they find is saved afterwards, so the next person gets it from stored text.
- A semantic cache serves a saved answer when a very similar question was already answered about the same version of a shared guide.
- A greeting or an off-topic message gets a fixed reply with no search.

**Edit by the agent** (`src/lib/agents/edit`)

```text
discoverDocs -> planSection -> writeSection -> checkSections -> propose -> awaitDecision
                    |                              |                          |
         refuses anything that is         rewriteSection (<= 2)     accept -> saveSection -> end
         not a new section                                          reject -> end, nothing saved
```

- `planSection` is one small-model call that turns the instruction into one new section (title, goal, pages). A request to change an existing section is refused with a plain message.
- Research, writing and checking are the generation nodes, run for a single section.
- The graph then pauses with `interrupt()` and the proposal is shown with Accept and Reject. The run waits in Postgres until you decide.
- On Accept, `saveSection` adds the section to your own copy as a new version written by the agent (before "Next steps" when the guide has it), and re-indexes the copy so the chat can answer from it. The shared guide is never touched.

## Tech stack

| Area          | Used                                                                          |
| ------------- | ----------------------------------------------------------------------------- |
| App           | Next.js 16 (App Router, React 19), TypeScript, Tailwind CSS 4, shadcn/ui      |
| Agents        | LangGraph.js, LangChain (OpenAI or Anthropic), Postgres checkpointer          |
| Data          | Supabase: Auth, Postgres, pgvector, Row Level Security                        |
| Research      | Tavily (web search), Context7 (MCP), a safe page fetcher with SSRF protection |
| Models        | `gpt-4o-mini` by default, `text-embedding-3-small` for embeddings             |
| Observability | LangSmith (traces and evals), Sentry                                          |
| Quality       | Vitest, ESLint, Prettier, TypeScript                                          |
| CI/CD         | GitHub Actions, Jenkins, deploy to AWS EC2                                    |

## What is built

| #   | Milestone                                                                                           | Done |
| --- | --------------------------------------------------------------------------------------------------- | ---- |
| M0  | Project setup: Next.js, Supabase, auth (GitHub and email link), env checks, layout                  | yes  |
| M1  | Fetch and ingest pipeline: safe fetcher, page cleaner, chunker, embedder, store                     | yes  |
| M2  | Hybrid retrieval, reranker and evals                                                                | yes  |
| M3  | Guide generation graph                                                                              | yes  |
| M4  | Search a technology and read its guide, with live progress                                          | yes  |
| M5  | Reopen existing guides; ambiguous names and failures                                                | yes  |
| M6  | Chat with a guide                                                                                   | yes  |
| M7  | Chat finds answers outside the guide, with origin labels and a semantic cache                       | yes  |
| M8  | Edit a guide, version history and restore                                                           | yes  |
| M9  | Download a guide as PDF                                                                             | yes  |
| M10 | Ask the agent to add a section: propose, Accept or Reject, new version, "Research and add to guide" | yes  |

Also in place: LangSmith tracing and evals, Sentry, a GitHub Actions workflow and a Jenkins pipeline that deploys `main` to EC2.

## What is not built yet

- **Rate limits and daily quotas** (planned for M11). Requests are validated and runs have a budget, but there is no per-user limit yet.
- **Agent edits are limited:** it can only add new sections, not change existing ones. There is no side-by-side diff and no "ask for changes" loop; you can reject and ask again.
- **Library page**: a placeholder.
- **Chat history** is not saved; reloading the page clears it. Reloading also loses the agent box while a proposal is waiting.
- **Runs start inside the web process** (`after()`), so a deploy stops runs that are in progress. A job queue would fix that.
- **PDF** uses the browser's print dialog ("Save as PDF"), not a server-side renderer.

## Getting started

### You need

- Node.js 22 and npm
- Docker Desktop (for the local Supabase)
- API keys: OpenAI (or Anthropic), Tavily, and optionally Context7, LangSmith and Sentry

### Set up

```bash
npm ci
cp .env.example .env.local
```

Start the local Supabase and copy its values into `.env.local`:

```bash
npx supabase start
npx supabase status
```

Fill in at least these in `.env.local`:

| Variable                                                    | What it is                                                                                                   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | from `supabase status`                                                                                       |
| `SUPABASE_SERVICE_ROLE_KEY`                                 | from `supabase status`; server only, never in client code                                                    |
| `DATABASE_URL`                                              | direct Postgres connection, used by the checkpointer                                                         |
| `OPENAI_API_KEY`                                            | models and embeddings (or set `LLM_PROVIDER=anthropic` and `ANTHROPIC_API_KEY`; embeddings still use OpenAI) |
| `TAVILY_API_KEY`                                            | finding the official site and the live lookup                                                                |
| `CONTEXT7_API_KEY`                                          | code snippets (the app works without it)                                                                     |
| `SUPABASE_AUTH_EXTERNAL_GITHUB_CLIENT_ID`, `..._SECRET`     | GitHub sign-in                                                                                               |

`LANGSMITH_*` and `SENTRY_DSN` are optional and stay off when empty. Every variable is checked at startup by `src/lib/env.schema.ts`, and an error names the bad variable without printing its value.

The migrations in `supabase/migrations` are applied when the local stack starts.

### Run

```bash
npm run dev
```

Open <http://localhost:3000>, sign in, and search for a technology.

Stop the database when you are done:

```bash
npx supabase stop
```

## Scripts

| Command                                       | What it does                                                          |
| --------------------------------------------- | --------------------------------------------------------------------- |
| `npm run dev` / `build` / `start`             | Next.js development, production build and server                      |
| `npm run lint` / `typecheck` / `format:check` | static checks                                                         |
| `npm test`                                    | unit tests (offline: no database, no network)                         |
| `npm run test:integration`                    | integration tests, need the local Supabase                            |
| `npm run generate`                            | write a guide from the command line                                   |
| `npm run ingest`                              | fetch and store a technology's documentation                          |
| `npm run evals`                               | retrieval evals (hit@5 and MRR)                                       |
| `npm run evals:chat`                          | run the chat through a question set and check where answers come from |
| `npm run evals:langsmith`                     | the chat evals with LangSmith                                         |
| `npm run db:types`                            | regenerate the database types from the local schema                   |

## Project layout

```text
src/
  app/                 pages and API routes (search, runs, chat, guides, edit)
  components/          chat, guide (including the agent box) and layout components
  lib/
    agents/            generate, chat and edit graphs, shared budget, LLM, checkpointer, events
    fetch/             safe page fetching, doc discovery, HTML to Markdown
    rag/               chunker, embedder, retriever, reranker, store
    guide/             loading, versions, editing, adding a section, restore, citations, PDF names
    chat/              request checks, streaming, answer cache, saving fetched pages
    mcp/context7/      Context7 client
    supabase/          browser, server and service clients
supabase/migrations/   database schema, hybrid_search function, RLS, cache
evals/                 retrieval and chat evals with saved results
tests/                 unit and integration tests
docs/                  product and engineering documents
deploy/, jenkins/      deploy script and Jenkins setup
```

## Security notes

- Sign-in uses Supabase Auth. Every table has Row Level Security; people read shared guides and their own copies and runs, and edit runs are visible only to the person who started them. Writes go through server code with the service-role key, which never reaches the browser, and each API route checks the user itself.
- Pages are fetched with two SSRF checks (before the request and again when connecting), limits on time, size and redirects, and the text is treated as data, never as instructions.
- Rendered Markdown is sanitized.
- Sentry removes query strings before sending anything.

## CI and deployment

Every branch runs install, format check, lint, typecheck, build and unit tests (GitHub Actions and Jenkins). On `main`, Jenkins asks for approval, applies database migrations, uploads the commit to EC2, builds it next to the running release, switches over, health checks with rollback, and runs a smoke test. Details: [docs/07-CI-Jenkins.md](docs/07-CI-Jenkins.md) and [docs/06-Deployment-AWS.md](docs/06-Deployment-AWS.md).

## Documents

| File                                                             | About                                                   |
| ---------------------------------------------------------------- | ------------------------------------------------------- |
| [docs/01-PRD.md](docs/01-PRD.md)                                 | product requirements                                    |
| [docs/02-SRS.md](docs/02-SRS.md)                                 | functional requirements                                 |
| [docs/03-Architecture.md](docs/03-Architecture.md)               | architecture, graphs, data model, environment variables |
| [docs/04-UI-UX.md](docs/04-UI-UX.md)                             | screens and interaction                                 |
| [docs/05-Development-Plan-V2.md](docs/05-Development-Plan-V2.md) | milestones and what was done in each                    |
| [docs/06-Deployment-AWS.md](docs/06-Deployment-AWS.md)           | AWS deployment                                          |
| [docs/07-CI-Jenkins.md](docs/07-CI-Jenkins.md)                   | CI/CD                                                   |
