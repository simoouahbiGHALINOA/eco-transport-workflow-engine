# Prisma database

This repository has its own isolated logical database, named `eco_transport_workflow_engine` per environment. Keep its connection and data separate from other ECO-SYS repositories. The repository-specific model is `EcosysTransportWorkflowEngineWorkflowRun` and includes `ecosystemProjectId` as the stable link to the ECO-SYS project registry.

## Schema and connection

- `prisma/mongodb/schema.prisma`

Set `DATABASE_URL` only in the deployment platform's secret manager; never commit connection strings. Use a distinct database name/credentials for development, test, and production. This repository change adds schema and validation guidance only; it does not provision a live database or configure credentials.

Validate and generate with the Prisma CLI version already used by this project. For a schema without an existing application package, install/use Prisma CLI 5.22.0 and validate the MongoDB schema. Do not run `db push` against production without an approved backup and migration review.

## ECO-SYS integration and security

Store only this service's domain records. Reference ecosystem entities through stable IDs and integrate through APIs/events; do not perform cross-repository database joins or duplicate central user/credential records. Restrict each database credential to this repository's database and rotate it through the secret manager.

This addition does not change the license already declared by this repository.
