# Ecosystem APIs

This guide is the entry point for discovering and integrating with the APIs
provided by this repository. API availability, routes, authentication
requirements, and supported versions depend on the deployed services and their
configuration; do not assume that an example route or capability is enabled.

## Find the API surface

1. Review the service and application documentation in this repository.
2. Locate route handlers, API specifications (such as OpenAPI), and deployment
   configuration for the service you intend to use.
3. Confirm the base URL, API version, authentication method, and required
   permissions with the service owner or deployment configuration.
4. Prefer a published OpenAPI specification or versioned API reference when
   one is available.

## Making requests

Use the base URL and routes documented for your deployment. For example, when
an endpoint requires a bearer token, pass it through an environment variable
rather than committing credentials or placing them in source code:

```sh
curl --fail-with-body \
  -H "Authorization: Bearer ${API_TOKEN}" \
  "${API_BASE_URL}/<documented-route>"
```

Replace `<documented-route>` with a route that is actually provided by the
target service. Do not send credentials to an untrusted host.

## Integration guidance

- Use only documented routes, methods, request fields, and response schemas.
- Follow the service's published authentication, authorization, and rate-limit
  requirements.
- Handle non-success HTTP responses explicitly; do not assume every response
  contains a successful result.
- Avoid logging access tokens, secrets, or sensitive request and response data.
- Treat API base URLs and credentials as deployment-specific configuration.
- Check the service's compatibility and versioning policy before upgrading a
  client or changing an integration.

## Reporting API changes

When adding or changing an API, update the relevant service documentation and
machine-readable API specification, if present. Document the route, HTTP
method, authentication and permissions, request and response formats, expected
errors, and any compatibility or migration impact. Keep examples aligned with
the implementation and avoid publishing secrets or private deployment details.
