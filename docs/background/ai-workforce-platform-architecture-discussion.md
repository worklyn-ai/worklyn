# AI Workforce Platform

## Product Vision & Preliminary Architecture Discussion

**Document status:** Discussion baseline --- not yet an approved
implementation specification\
**Date:** 2026-12-02\
**Purpose:** Transfer the product vision and architecture discussion
into a working document for continued planning with Claude Code.

------------------------------------------------------------------------

## 1. Executive Summary

The proposed product is an **AI Workforce Platform**: a self-hosted
environment where human employees and AI agents collaborate across
projects, departments, teams, and multiple computers.

It is more than an agent dashboard. The platform should provide the
organizational structure, task coordination, distributed execution,
security, governance, and monitoring needed to operate AI workers as
part of a real company.

### Confirmed product decisions

  -----------------------------------------------------------------------
  Area                                Decision
  ----------------------------------- -----------------------------------
  Purpose                             Both software-development teams and
                                      general-purpose AI workforce

  Network                             Local, remote, and cloud-connected
                                      workers

  Management                          Central orchestration plus
                                      controlled agent collaboration

  Ambition                            Internal company platform

  Deployment                          Self-hosted

  Organizations                       Multi-tenant

  Execution                           Hybrid: local and remote

  AI providers                        Multiple providers

  Collaboration                       Managed collaboration
  -----------------------------------------------------------------------

### Core product principle

**One workspace. Multiple teams. Connected AI agents. Human
supervision.**

The platform should let humans create projects and goals, coordinate AI
teams, observe work in real time, review results, and approve sensitive
actions.

------------------------------------------------------------------------

## 2. Product Vision and Scope

### 2.1 Participants

The platform has four main participant types:

1.  **Human users** --- define goals, create projects, manage teams,
    review results, and approve actions.
2.  **AI Manager agents** --- help plan work, coordinate teams, and
    recommend task assignments.
3.  **Specialist AI agents** --- perform specific responsibilities such
    as architecture, backend development, frontend development, QA,
    security, research, marketing, and operations.
4.  **Workers / machines** --- provide the execution environments where
    agent runtimes perform work.

An important distinction:

-   A **team** is an organizational unit.
-   An **agent** is a worker with a defined role and capabilities.
-   A **worker** is a machine or execution environment.
-   An **agent instance** is a running instance of an agent on a worker.

### 2.2 Potential departments

The platform should not be limited to software development. Possible
departments include:

-   Software Engineering
-   Quality Assurance
-   Security
-   Research & Development
-   Business Operations
-   Marketing

A company can create its own departments, teams, roles, and agent
configurations.

### 2.3 Core modules

1.  **Organization Management**
    -   Organizations, departments, teams, members, roles, and
        permissions.
2.  **AI Agent Management**
    -   Agent registration, definitions, capabilities, models, tools,
        configuration, and health.
3.  **Orchestration & Workflow**
    -   Task distribution, delegation, dependencies, scheduling,
        coordination, retries, and approvals.
4.  **Network & Worker Management**
    -   Machine registration, connectivity, capabilities, health, remote
        execution, and worker lifecycle.
5.  **Security & Governance**
    -   RBAC, tenant isolation, secrets, execution restrictions,
        approval policies, and audit logs.
6.  **Workspace & Monitoring**
    -   Desktop and web interfaces, chat, task boards, activity, logs,
        artifacts, and analytics.

------------------------------------------------------------------------

## 3. Architectural Direction

### 3.1 Recommended architecture

Use a **centralized control plane with distributed execution planes**.

The platform has three broad layers:

1.  **Experience Layer** --- desktop and web applications used by
    people.
2.  **Control Plane** --- central services that manage identity,
    organizations, agents, tasks, policies, orchestration, and
    monitoring.
3.  **Execution Plane** --- local, remote, and cloud workers that
    execute AI tasks.

The core principle is:

> The Control Plane decides and coordinates what should happen. The
> Execution Plane performs the work. The Experience Layer lets humans
> supervise and manage everything.

The desktop application is not necessarily the central server. It can
act as a client, a local worker host, or both. The web application and
desktop application should use the same backend, identity system, and
permission model.

### 3.2 High-level component diagram

``` mermaid
flowchart TB
    subgraph CLIENTS["Experience Layer"]
        DESKTOP["Desktop App"]
        WEB["Web App"]
    end

    subgraph CONTROL["Central Control Plane"]
        API["Platform API"]
        IAM["Identity and Organization"]
        PROJECT["Projects and Teams"]
        REG["Agent and Worker Registry"]
        ORCH["Task Orchestrator"]
        MODEL["Model Gateway"]
        GOV["Security and Governance"]
        EVENTS["Event and Messaging"]
        AUDIT["Monitoring and Audit"]
    end

    subgraph DATA["Data Infrastructure"]
        DB[("PostgreSQL")]
        REDIS[("Redis")]
        NATS[("NATS JetStream")]
        OBJECT[("Object Storage")]
    end

    subgraph EXECUTION["Distributed Execution Plane"]
        LOCAL["Local Worker"]
        REMOTE["Remote Worker"]
        CLOUD["Cloud Worker"]
    end

    subgraph RUNTIMES["Agent Runtime Adapters"]
        CLAUDE["Claude Code"]
        OPENHANDS["OpenHands"]
        CUSTOM["Custom Agent Runtime"]
        OTHER["Other Providers / Runtimes"]
    end

    DESKTOP --> API
    WEB --> API
    API --> IAM
    API --> PROJECT
    API --> REG
    API --> ORCH
    API --> MODEL
    API --> GOV
    ORCH <--> EVENTS
    ORCH --> DB
    IAM --> DB
    PROJECT --> DB
    REG --> DB
    EVENTS <--> NATS
    API --> REDIS
    ORCH --> OBJECT
    LOCAL <--> NATS
    REMOTE <--> NATS
    CLOUD <--> NATS
    LOCAL --> CLAUDE
    REMOTE --> OPENHANDS
    CLOUD --> CUSTOM
    CLOUD --> OTHER
```

This is a conceptual diagram, not a finalized deployment diagram or
service contract.

------------------------------------------------------------------------

## 4. Self-Hosted and Multi-Tenant Model

### 4.1 Deployment decision

The platform will be self-hosted. The company controls its
infrastructure, data, and deployment.

The software should nevertheless support multiple organizations inside
one installation.

### 4.2 Tenant model

The intended long-term model is:

-   One platform installation can host multiple independent
    organizations.
-   Each organization has its own users, departments, teams, projects,
    agents, credentials, policies, and audit records.
-   Users may belong to more than one organization.
-   Membership and roles are scoped to an organization.
-   All organization-owned records are tenant-scoped.
-   Cross-tenant access is prohibited unless a specific, audited
    platform-level administrative mechanism authorizes it.

### 4.3 Database isolation options

  -----------------------------------------------------------------------
  Strategy                Advantages              Trade-offs
  ----------------------- ----------------------- -----------------------
  Shared tables with      Simple operations,      Requires strict tenant
  `organization_id` and   efficient shared        scoping and careful
  PostgreSQL RLS          infrastructure          testing

  Separate schemas        Stronger logical        More complex migrations
                          separation              and schema management

  Separate databases      Strong database-level   More infrastructure and
                          isolation               operational overhead
  -----------------------------------------------------------------------

**Initial recommendation:** PostgreSQL shared tables with mandatory
`organization_id` fields and Row-Level Security (RLS), plus
application-level authorization and tenant-isolation tests.

The data-access layer must not rely only on developers remembering to
add tenant filters. Tenant context should be established and enforced
centrally.

Design an upgrade path for dedicated databases for organizations with
stronger isolation requirements.

### 4.4 Unresolved organization-scope question

The previous discussion considered three possibilities:

-   A. One company with multiple departments and teams.
-   B. Multiple independent companies.
-   C. Both: multiple independent companies, each with departments and
    teams.

The architectural preference was **C**, even if the first installation
is initially used by one company. This is a recommendation, not yet a
separately confirmed answer.

------------------------------------------------------------------------

## 5. Distributed Worker Network

### 5.1 Recommended topology

Use a **Hub-and-Spoke** model:

-   Hub: self-hosted Control Plane.
-   Spokes: local, remote, and cloud-connected worker machines.

Workers should normally establish outbound authenticated connections to
the central platform. Avoid requiring inbound public ports on every
worker.

### 5.2 Worker lifecycle

1.  Worker Runtime starts.
2.  Worker authenticates using a machine identity and enrollment
    process.
3.  Worker establishes an outbound secure connection.
4.  Platform registers the worker and its capabilities.
5.  Worker reports health and availability.
6.  Orchestrator assigns an authorized task.
7.  Worker executes the task in an isolated workspace.
8.  Worker streams progress, logs, and results.
9.  Worker reports completion or failure.
10. Worker reconnects and recovers safely after network interruptions.

### 5.3 Worker responsibilities

A Worker Runtime should:

-   Register its machine.
-   Authenticate securely.
-   Report online/offline status and capabilities.
-   Receive authorized task assignments.
-   Launch and supervise agent runtimes.
-   Execute tasks in isolated workspaces.
-   Stream progress and logs.
-   Upload artifacts and results.
-   Support cancellation and graceful shutdown.
-   Recover from disconnects and restarts.
-   Enforce local execution restrictions and resource limits.

The Worker Runtime should be an independent executable, not embedded
inside the Spring Boot backend.

### 5.4 Communication technology candidates

  -----------------------------------------------------------------------
  Technology                          Responsibility
  ----------------------------------- -----------------------------------
  HTTPS                               Enrollment, registration,
                                      configuration, management APIs

  WebSocket                           Live status and progress to
                                      clients, and potentially worker
                                      sessions

  NATS JetStream                      Durable task and event messaging

  PostgreSQL                          Persistent business and execution
                                      records

  Redis                               Cache and transient coordination

  S3-compatible storage / MinIO       Files, artifacts, and execution
                                      outputs
  -----------------------------------------------------------------------

**NATS JetStream is the current recommendation** for durable messaging
because worker disconnects, acknowledgments, redelivery, and recovery
matter.

A delivered message must not automatically cause duplicate work. The
design needs:

-   Task IDs and execution IDs.
-   Idempotency keys.
-   Acknowledgment policies.
-   Execution leases or ownership.
-   Retry and dead-letter policies.
-   Cancellation semantics.
-   Recovery after worker disconnection.
-   Clear handling of tasks whose outcome is unknown after a worker
    crash.

Do not assume exactly-once execution is guaranteed. Design for
at-least-once delivery with idempotent task handling and explicit
execution-state reconciliation.

------------------------------------------------------------------------

## 6. Agent Identity, Definitions, and Runtime Adapters

### 6.1 Separate agent identity from model and runtime

An agent definition should remain stable even if its underlying model
provider or execution runtime changes.

Example: a **Backend Developer Agent** can have:

-   Role: Backend Developer.
-   Instructions: Backend engineering standards.
-   Capabilities: Java, Spring Boot, SQL.
-   Permissions: Assigned project workspace.
-   Tools: Git, terminal, filesystem, testing tools.
-   Model preference: Anthropic, OpenAI, Google, or local model.
-   Runtime preference: Claude Code, OpenHands, or a custom runtime.

### 6.2 Conceptual agent model

``` mermaid
flowchart TB
    A["Agent Definition"]
    A --> B["Identity and Role"]
    A --> C["Instructions"]
    A --> D["Capabilities"]
    A --> E["Tool Permissions"]
    A --> F["Model Policy"]
    A --> G["Runtime Policy"]

    F --> H["Anthropic"]
    F --> I["OpenAI"]
    F --> J["Google"]
    F --> K["Local Models"]

    G --> L["Claude Code Adapter"]
    G --> M["OpenHands Adapter"]
    G --> N["Custom Runtime Adapter"]
```

### 6.3 Important concepts

-   **Agent:** Stable definition of a worker's identity, role, and
    policy.
-   **Agent Instance:** A running instance of an agent.
-   **Worker:** The machine or execution environment hosting the
    instance.
-   **Runtime Adapter:** Integration that launches and communicates with
    a particular agent runtime.
-   **Model Provider:** The service or local model used for inference.
-   **Tool:** A capability an agent may invoke under an explicit
    permission policy.

The platform should not tightly couple an agent definition to one model
or one machine.

### 6.4 Model Gateway

Build a centralized Model Gateway responsible for:

-   Provider registration.
-   Model catalog and capability metadata.
-   API credential management.
-   Request and response adaptation.
-   Streaming.
-   Usage and cost tracking.
-   Rate limiting and quotas.
-   Provider availability.
-   Configurable fallback policies.

Providers do not have identical capabilities. Tool calling, structured
output, streaming, context windows, multimodal features, and other
behavior differ. Use a common internal interface while retaining
provider-specific capabilities.

Do not distribute provider API keys to workers unnecessarily. Use
controlled credential delegation and short-lived credentials where
possible.

### 6.5 Candidate integrations

Potential integrations include:

-   OpenHands for coding-agent execution.
-   Claude Code for development execution.
-   n8n for external workflow automation.
-   MCP for standardized tool integration.

These should be optional integrations, not hard dependencies of the core
platform. The platform should expose stable adapter interfaces so
integrations can be added, replaced, or disabled.

------------------------------------------------------------------------

## 7. Managed Collaboration and Orchestration

### 7.1 Collaboration model

Use managed collaboration with controlled delegation.

Three communication patterns are supported:

1.  **Hierarchical:** Manager agent proposes or coordinates work for
    specialist agents.
2.  **Collaborative:** Agents request information or assistance from
    other agents.
3.  **Event-driven:** Agents and services react to events such as task
    completion, failure, approval, or dependency resolution.

The Orchestrator remains authoritative for task ownership, state,
dependencies, routing, retries, and policy enforcement.

An AI Manager may recommend assignments, but it must not bypass
orchestration and authorization rules.

### 7.2 Authority model

  Participant          Responsibility
  -------------------- ------------------------------------------------------
  Human                Defines goals, policies, and approvals
  Team Manager Agent   Plans and coordinates work within its authority
  Specialist Agent     Performs assigned work
  Orchestrator         Enforces state, assignment, routing, and permissions

### 7.3 Example workflow

A human creates a task:

> Build a customer management module with login, customer registration,
> and customer search.

Possible workflow:

1.  Project Manager Agent analyzes requirements and proposes subtasks.
2.  Architect Agent prepares architecture and API/database
    specifications.
3.  UI Designer Agent prepares interface specifications.
4.  Human or policy gate approves required designs.
5.  Backend Agent develops APIs.
6.  Frontend Agent develops the UI.
7.  QA Agent tests the implementation.
8.  Security Agent reviews relevant risks.
9.  Human reviews and accepts the final result.

Tasks may run in parallel only when dependencies and shared-resource
constraints permit it.

### 7.4 Controlled agent-to-agent delegation

An agent may request assistance from another agent, but it cannot freely
bypass the platform.

For example:

-   Backend Agent requests database design advice from Architect Agent.
-   The request is recorded.
-   Orchestrator validates permissions and policy.
-   Orchestrator creates or authorizes a subtask.
-   The result is attached to the original task.
-   Human users can inspect the communication history.

### 7.5 Task lifecycle

``` mermaid
stateDiagram-v2
    [*] --> Created
    Created --> Planning
    Planning --> AwaitingApproval
    AwaitingApproval --> Assigned: Approved
    Assigned --> Running
    Running --> Review
    Review --> Completed: Passed
    Review --> Rework: Failed
    Rework --> Assigned
    Running --> Blocked: Dependency
    Blocked --> Assigned: Resolved
    Running --> Failed: Error
    Failed --> Assigned: Retry authorized
    Completed --> [*]
```

This is an initial conceptual state machine. The final state model
should distinguish task status from execution-attempt status.

### 7.6 Task data

Each task should include:

-   Unique task ID.
-   Organization ID and project ID.
-   Parent task ID, if delegated.
-   Assigned team and agent.
-   Priority and deadline.
-   Dependencies.
-   Input and expected output.
-   Execution history.
-   Approval requirements.
-   Retry policy.
-   Current status.
-   Creation and update metadata.

------------------------------------------------------------------------

## 8. Backend Architecture

### 8.1 Recommended approach

Start with a **Modular Monolith + Independent Worker Runtime + Messaging
Infrastructure**.

Do not start with many microservices unless there is a demonstrated
need.

The backend should be one deployable Spring Boot application initially,
with clear internal module boundaries and explicit interfaces.

### 8.2 Proposed backend modules

1.  Identity and Organization
2.  Projects and Teams
3.  Agent Management
4.  Task Management
5.  Orchestration
6.  Model Gateway
7.  Worker Management
8.  Security and Governance
9.  Audit and Monitoring
10. Artifact and File Management
11. Integration Management

Each module should own its domain logic and data-access
responsibilities. Avoid arbitrary cross-module database access. Use
defined application interfaces and domain events where appropriate.

### 8.3 Why not microservices immediately?

  -----------------------------------------------------------------------
  Modular monolith                    Microservices
  ----------------------------------- -----------------------------------
  Easier initial development          Independent deployment

  Simpler debugging                   Independent scaling

  Simpler transactions                Distributed consistency complexity

  Lower infrastructure overhead       More operational overhead

  Requires disciplined module         Requires stable service contracts
  boundaries                          
  -----------------------------------------------------------------------

Potential future extraction candidates:

-   Orchestration Service.
-   Worker Gateway.
-   Model Gateway.
-   Event Processing Service.

Extract modules only when scaling, team ownership, reliability, or
deployment requirements justify it.

------------------------------------------------------------------------

## 9. Proposed Technology Stack

These are candidates for architecture review, not final locked
decisions.

  -----------------------------------------------------------------------
  Layer                   Proposed technology     Reason
  ----------------------- ----------------------- -----------------------
  Desktop                 Tauri + React +         Cross-platform desktop
                          TypeScript              using web technologies

  Web                     Next.js + React +       Web management
                          TypeScript              application

  Backend                 Java 21 + Spring Boot   Business logic and
                                                  platform APIs

  Worker Runtime          Go (candidate)          Lightweight background
                                                  service and concurrency

  Agent adapters          Python and provider     Compatibility with AI
                          SDKs                    ecosystem

  Database                PostgreSQL              Relational persistence

  Tenant isolation        PostgreSQL RLS          Database-level tenant
                                                  protection

  Messaging               NATS JetStream          Durable task and event
                                                  messaging

  Cache                   Redis                   Caching and transient
                                                  coordination

  Object storage          MinIO / S3-compatible   Artifacts and documents

  Authentication          Keycloak / OIDC         Identity and enterprise
                                                  authentication

  API                     REST + OpenAPI          Standardized interfaces

  Live updates            WebSocket               Real-time UI updates

  Observability           OpenTelemetry           Traces, metrics, and
                                                  logs
  -----------------------------------------------------------------------

### 9.1 Worker language decision is still open

Go is a candidate for the Worker Runtime because it can produce
lightweight standalone services with good concurrency and networking
support.

Python is also viable and may accelerate development if the worker needs
extensive AI-library integration.

Decide after defining:

-   Worker process lifecycle.
-   Runtime adapter interface.
-   Plugin model.
-   Isolation approach.
-   Resource management.
-   Cross-platform requirements.
-   Packaging and auto-update needs.

Do not choose a language solely because it is popular.

------------------------------------------------------------------------

## 10. Desktop and Web Application Responsibilities

Both applications use the same central backend, identity, authorization,
and domain APIs.

### 10.1 Desktop application

Potential responsibilities:

-   Local worker installation and management.
-   Local machine health and resource monitoring.
-   Local development workspace access.
-   Agent execution and terminal logs.
-   Local file and artifact access.
-   Remote worker monitoring and authorized controls.
-   Notifications and approval requests.

The desktop app should not duplicate central business logic.

### 10.2 Web application

Potential responsibilities:

-   Organization and department management.
-   Users, roles, and teams.
-   Project and task management.
-   Agent registration and configuration.
-   Worker monitoring.
-   Approval center.
-   Execution history and audit records.
-   Reports and analytics.
-   Platform administration.

### 10.3 Shared interface principles

-   Same identity and permissions.
-   Same project and task state.
-   Consistent agent and worker status.
-   Real-time updates.
-   Clear distinction between local and remote resources.
-   No bypass of backend authorization through the desktop client.

------------------------------------------------------------------------

## 11. Security and Governance

Security is a foundational requirement because agents can execute
commands, modify files, use tools, and interact with development
environments.

### 11.1 Security boundaries

1.  **Identity boundary:** Every human, organization, worker, and agent
    has a distinct identity.
2.  **Organization boundary:** Cross-tenant access is prohibited by
    default.
3.  **Execution boundary:** Agents execute in isolated workspaces with
    resource limits and restricted filesystem/network access.
4.  **Tool boundary:** Every tool has explicit allowed operations and
    authorization policies.
5.  **Approval boundary:** Sensitive operations require human approval
    according to company policy.
6.  **Audit boundary:** Assignments, executions, tool actions,
    approvals, and administrative changes are recorded.

### 11.2 Separate security concepts

-   **Authentication:** Who is this user, worker, or agent?
-   **Authorization:** What may this identity access?
-   **Execution policy:** What may this agent execute?
-   **Approval policy:** Which actions require human approval?

An agent must not be able to change its own permissions or approve its
own sensitive actions.

### 11.3 Example action policies

  Action                           Initial policy
  -------------------------------- --------------------------------------
  Read permitted project files     Allowed within assigned scope
  Edit assigned workspace          Allowed within assigned scope
  Run approved tests               Allowed within execution policy
  Access unrelated project files   Denied
  Read company secrets             Restricted and explicitly authorized
  Push code                        Approval or policy-controlled
  Deploy to production             Human approval required
  Change agent permissions         Authorized human administrator only

### 11.4 Additional security requirements

-   Secure worker enrollment and machine identity.
-   Credential rotation and revocation.
-   Short-lived credentials where possible.
-   TLS for network communication.
-   Least privilege.
-   Execution sandboxing.
-   Filesystem and network restrictions.
-   Resource quotas and timeouts.
-   Audit-log integrity and retention.
-   Secure secret storage.
-   Prompt-injection and untrusted-input handling.
-   Supply-chain security for worker and runtime updates.
-   Backup and recovery procedures.

Relevant security references to evaluate include OWASP guidance, OAuth
2.0/OIDC, and secure software supply-chain practices.

------------------------------------------------------------------------

## 12. Self-Hosted Deployment

### 12.1 Initial deployment model

Start with one company's private installation, while retaining
multi-tenant capabilities in the product architecture.

Potential central components:

  Component        Location
  ---------------- -------------------------------------------------
  Web frontend     Central server
  Backend API      Central server
  PostgreSQL       Central server
  NATS JetStream   Central server
  Redis            Central server
  Object storage   Central server
  Desktop app      User computers
  Worker Runtime   User and remote computers
  AI model         External provider API or local inference server

### 12.2 Deployment evolution

**Initial:** Single company installation with multiple departments,
teams, and workers.

**Later:** Multiple independent organizations on one installation, with
stronger tenant administration, quotas, and isolation.

**Optional advanced deployment:** Dedicated databases or separate
installations for organizations with stronger isolation requirements.

### 12.3 Private / offline-capable deployment

Some companies may require no external cloud dependencies.

The architecture should eventually support:

-   Local model inference.
-   Local object storage.
-   Local identity services.
-   Private networking.
-   Controlled provider connectivity.
-   Restricted or offline worker environments.

Do not assume every deployment will have unrestricted internet access.

------------------------------------------------------------------------

## 13. Main Architectural Trade-offs and Risks

  -----------------------------------------------------------------------
  Decision                Current recommendation  Main trade-off
  ----------------------- ----------------------- -----------------------
  Self-hosted deployment  Private company         Company operates
                          installation            infrastructure and
                                                  upgrades

  Multi-tenancy           Shared tables + RLS     Requires strict tenant
                          initially               security

  Distributed execution   Outbound worker         Requires reconnect and
                          connections             recovery handling

  Messaging               NATS JetStream          Additional
                                                  infrastructure to
                                                  operate

  Multiple providers      Model Gateway           Provider capabilities
                                                  differ

  Managed collaboration   Central orchestrator    More control, less
                                                  unrestricted autonomy

  Backend                 Modular monolith        Requires disciplined
                                                  module boundaries

  Worker runtime          Independent service     Additional deployment
                                                  and compatibility work

  Desktop + web           Shared backend          Two frontend clients to
                                                  maintain

  Worker isolation        Sandboxed execution     Additional complexity
                                                  and resource overhead
  -----------------------------------------------------------------------

### Main risks to design for

1.  **Distributed execution:** Workers can disconnect during tasks.
2.  **Tenant isolation:** One organization's data must never leak into
    another's.
3.  **Provider differences:** Models behave differently even with
    similar instructions.
4.  **Cost management:** Agents can generate unnecessary or expensive
    work.
5.  **Coordination:** Agents can create circular dependencies, duplicate
    work, or conflicting changes.
6.  **Security:** Agents can execute actions with real consequences.
7.  **Observability:** Distributed executions are difficult to debug
    without correlated logs, metrics, and traces.
8.  **Recovery:** The platform must reconcile task and execution state
    after crashes or network failures.

------------------------------------------------------------------------

## 14. Development Roadmap

Build in stages. Prove the central architecture before adding advanced
features.

### Phase 1 --- Platform Foundation

-   Repository and development standards.
-   Organization and user management.
-   Authentication and authorization.
-   Departments and teams.
-   Projects.
-   Database and tenant isolation.
-   API conventions and documentation.

### Phase 2 --- Agent Management

-   Agent registry.
-   Agent definitions and capabilities.
-   Agent configuration.
-   Model Gateway.
-   Provider adapters.
-   Runtime adapter contracts.
-   Agent status.

### Phase 3 --- Worker Network

-   Worker Runtime.
-   Machine registration and enrollment.
-   Worker authentication.
-   Local and remote connectivity.
-   Worker health monitoring.
-   Secure task delivery.
-   Reconnection and recovery.

### Phase 4 --- AI Orchestration

-   Task assignment.
-   Task dependencies.
-   Agent collaboration.
-   Controlled delegation.
-   Execution lifecycle.
-   Retry and cancellation.
-   Approval workflows.

### Phase 5 --- Desktop and Web

-   Dashboard.
-   Organization and team management.
-   Project workspace.
-   Agent monitoring.
-   Worker monitoring.
-   Task boards.
-   Live activity.
-   Approval center.
-   Execution logs and artifacts.

### Phase 6 --- Enterprise Capabilities

-   Advanced security and audit.
-   Usage and cost management.
-   Analytics.
-   Resource quotas.
-   Backup and disaster recovery.
-   Advanced integrations.
-   Scaling and service extraction where justified.

### Initial demonstration workflow

The first end-to-end demonstration should prove:

1.  Create an organization.
2.  Create a software development team.
3.  Register three AI agents.
4.  Connect two different computers.
5.  Assign a task to the team.
6.  Orchestrator distributes work.
7.  Agents execute on assigned machines.
8.  Human reviews results in the desktop or web application.

### Features to postpone

-   Public agent marketplace.
-   Billing and subscription management.
-   Advanced analytics.
-   Autonomous agent-to-agent negotiation.
-   Large-scale multi-region deployment.
-   Premature microservice decomposition.

------------------------------------------------------------------------

## 15. Initial Engineering Standards

The project should establish engineering standards before
implementation.

  Area              Standard
  ----------------- ------------------------------------------------------
  Architecture      Domain-driven design and modular boundaries
  API               REST + OpenAPI
  Messaging         Versioned event contracts
  Security          Least privilege, RBAC, tenant isolation
  Code quality      Formatting, linting, static analysis, code review
  Testing           Unit, integration, contract, security, and E2E tests
  Delivery          CI/CD and controlled releases
  Observability     Correlated logs, metrics, and distributed traces
  Documentation     Architecture Decision Records (ADRs)
  Version control   Git, feature branches, pull requests
  Database          Versioned migrations and tenant-isolation tests
  Configuration     Environment-based configuration and managed secrets

### Recommended repository documentation

-   `README.md` --- project overview and local setup.
-   `docs/architecture/` --- architecture and component documents.
-   `docs/decisions/` --- Architecture Decision Records.
-   `docs/security/` --- threat model and security requirements.
-   `docs/protocols/` --- worker, agent, and event contracts.
-   `docs/development/` --- development standards and workflows.

------------------------------------------------------------------------

## 16. Decisions Still Requiring Validation

The architecture is a discussion baseline. The following points should
not be treated as finalized implementation decisions.

  -----------------------------------------------------------------------
  Topic                   Current direction       Still needs validation
  ----------------------- ----------------------- -----------------------
  Organization model      Multiple companies,     Confirm whether this is
                          each with departments   the intended long-term
                          and teams               scope

  Worker language         Go candidate            Compare Go and Python
                                                  against worker
                                                  requirements

  Backend deployment      Modular monolith        Define module
                                                  boundaries and
                                                  deployment profile

  Messaging               NATS JetStream          Validate delivery,
                                                  recovery, and
                                                  operational
                                                  requirements

  Tenant isolation        PostgreSQL RLS          Define threat model and
                                                  test strategy

  Runtime integrations    Claude Code, OpenHands, Validate supported
                          custom adapters         interfaces and
                                                  licensing/operational
                                                  constraints

  Model Gateway           Common interface with   Define provider
                          provider-specific       contract and credential
                          capabilities            handling

  Execution isolation     Sandboxed workspaces    Choose sandbox
                                                  technology and
                                                  supported operating
                                                  systems

  Desktop capabilities    Tauri                   Define exact local
                                                  machine access and
                                                  security boundaries

  Deployment              Self-hosted             Define supported
                                                  installation and
                                                  upgrade model
  -----------------------------------------------------------------------

------------------------------------------------------------------------

## 17. Recommended Next Deliverables Before Coding

Do not jump directly into implementation. First create and review these
architecture artifacts:

1.  **Product Requirements Document (PRD)**
    -   Users, use cases, requirements, non-functional requirements, and
        scope.
2.  **System Architecture Document (SAD / ADD)**
    -   Context, containers, components, deployment, and key design
        decisions.
3.  **Domain Model**
    -   Organization, user, department, team, project, agent, worker,
        task, execution, and artifact.
4.  **Database Design**
    -   Entity relationships, tenant isolation, indexes, migrations, and
        retention.
5.  **API Specification**
    -   REST endpoints, authentication, authorization, and error
        conventions.
6.  **Worker Protocol Specification**
    -   Enrollment, identity, heartbeat, task delivery, progress,
        results, cancellation, and reconnect behavior.
7.  **Event Contract Specification**
    -   Event names, schemas, versioning, delivery semantics, and
        idempotency.
8.  **Security Threat Model**
    -   Tenant isolation, worker compromise, tool abuse, secrets,
        sandbox escape, and prompt injection.
9.  **UI/UX Information Architecture**
    -   Desktop and web navigation, screens, user journeys, and
        role-based views.
10. **Development Plan**
    -   Milestones, repository structure, CI/CD, test strategy, and
        acceptance criteria.

------------------------------------------------------------------------

## 18. Guidance for Continuing with Claude Code

Use this document as the initial product and architecture context. Do
not treat it as permission to immediately generate the entire
application.

### Suggested first prompt

``` text
We are planning an enterprise AI Workforce Platform.

Read the complete AI Workforce Platform product vision and
preliminary architecture document before proposing implementation.

Your role is to act as a:
- Principal Software Architect
- Enterprise Application Architect
- Distributed Systems Architect
- Security Architect
- Technical Product Advisor

Important constraints:
1. Do not start coding yet.
2. Do not create the full application yet.
3. Review the proposed architecture critically.
4. Identify contradictions, missing requirements, and hidden risks.
5. Challenge technology choices where appropriate.
6. Distinguish confirmed decisions from assumptions.
7. Do not silently turn recommendations into approved decisions.
8. Prefer maintainable, secure, testable, standards-based design.
9. Consider self-hosted deployment, multi-tenancy, hybrid workers,
   multiple AI providers, and managed agent collaboration.
10. Keep the architecture suitable for a real development team.

First, produce:
- Architecture review
- Missing requirements
- Risk assessment
- Key Architecture Decision Records (ADRs)
- Questions that must be answered before implementation

Then help us produce the PRD and Architecture Design Document.

Wait for human approval before moving to implementation.
```

------------------------------------------------------------------------

## 19. Final Product Direction

The product should be designed as an **AI Workforce Operating
Platform**.

It should allow a company to:

-   Organize human and AI workers.
-   Create teams and departments.
-   Register and manage AI agents.
-   Connect machines across a network.
-   Execute tasks locally and remotely.
-   Use different AI model providers.
-   Coordinate agents through managed workflows.
-   Supervise and approve sensitive actions.
-   Track all work through auditable records.

The most important architectural principle is to keep these concerns
separate:

**Organization ≠ Agent ≠ Model ≠ Runtime ≠ Worker ≠ Task.**

Keeping these concepts independent will make the platform easier to
extend, secure, operate, and scale.

**Current status: Architecture discussion baseline. No implementation
architecture has been formally approved yet.**
