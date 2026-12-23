# innovation-hub-backend

Core delivery platform Node.js Backend Template.

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Local stack](#local-stack)
  - [Start order](#start-order)
  - [Ports](#ports)
  - [Sign-in stub users](#sign-in-stub-users)
  - [Made-up content and media](#made-up-content-and-media)
  - [Development service token](#development-service-token)
- [Local development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
  - [Testing](#testing)
  - [Production](#production)
  - [Npm scripts](#npm-scripts)
  - [Update dependencies](#update-dependencies)
  - [Formatting](#formatting)
    - [Windows prettier issue](#windows-prettier-issue)
- [API endpoints](#api-endpoints)
  - [Reading a page's content](#reading-a-pages-content)
  - [The content model](#the-content-model)
- [Development helpers](#development-helpers)
  - [MongoDB Locks](#mongodb-locks)
  - [Proxy](#proxy)
- [Docker](#docker)
  - [Docker Compose](#docker-compose)
  - [Dependabot](#dependabot)
  - [SonarCloud](#sonarcloud)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Requirements

### Node.js

Please install [Node.js](http://nodejs.org/) `>= v24` and [npm](https://nodejs.org/) `>= v11`. You will find it
easier to use the Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd innovation-hub-backend
nvm use
```

## Local stack

The whole platform runs on your machine: this service and its stores in Docker, and the frontend
([innovation-hub-frontend](https://github.com/DEFRA/innovation-hub-frontend)) and admin service
([innovation-hub-admin](https://github.com/DEFRA/innovation-hub-admin)) with `npm run dev`. A
sign-in stub stands in for Defra's Entra ID, and all content is made up.

### Start order

1. This service and its stores, from this repo:

   ```bash
   docker compose up --build -d
   ```

   The backend runs in a container with `npm run dev`, and reloads when you change `src`. Check it
   answers:

   ```bash
   curl localhost:3001/health
   ```

2. The frontend, from its repo: `npm run dev`. It answers on port 3000.
3. The admin service, from its repo: `PORT=3002 npm run dev`.

Then open <http://localhost:3000/>: you are sent to the sign-in stub. Sign in as one of the users
below.

To stop the stack, run `docker compose down` here. MongoDB's data is kept in the `mongodb-data`
volume, so it survives stopping the stack and recreating its containers. Add `-v` to remove it
as well; the backend seeds its made-up content again when it next starts.

### Ports

| Port  | What                                                                                  |
| :---- | :------------------------------------------------------------------------------------ |
| 3000  | Frontend                                                                              |
| 3001  | This service                                                                          |
| 3002  | Admin service                                                                         |
| 4566  | Floci, standing in for AWS (S3, SQS, SNS, DynamoDB)                                   |
| 7337  | CDP's uploader, with its mock virus scanner                                           |
| 6379  | Redis, for the frontend's and admin service's sessions when they run with `npm start` |
| 8180  | Sign-in stub ([mock-oauth2-server](https://github.com/navikt/mock-oauth2-server))     |
| 27017 | MongoDB                                                                               |

Nothing else may be listening on these ports.

### Sign-in stub users

The stub's sign-in page asks for a user name. Its issuer is `http://localhost:8180/entra`, and its
users are set in [compose/oidc/config.json](./compose/oidc/config.json):

| User name      | Roles                                    | Can reach                                                               |
| :------------- | :--------------------------------------- | :---------------------------------------------------------------------- |
| `reader`       | `Innovation.Reader`                      | The frontend                                                            |
| `admin`        | `Innovation.Reader`, `Innovation.Admin`  | The frontend and the admin service                                      |
| `author`       | `Innovation.Reader`, `Innovation.Author` | The frontend, and writing playcards in the admin service                |
| `author2`      | `Innovation.Reader`, `Innovation.Author` | The same, as a second author, to check authors see only their own cards |
| `editor`       | `Innovation.Reader`, `Innovation.Editor` | The frontend, and reviewing playcards in the admin service              |
| any other name | none                                     | Only the access-refused page                                            |

Each has a fixed made-up object ID and an `@example.com` email address. There are no passwords.

### Made-up content and media

- `SEED_FIXTURES: true` in [compose.yml](./compose.yml) loads a made-up content package,
  [src/fixtures/content/](./src/fixtures/content/), at start-up when no version is active, so the
  other services have pages to read. It goes through the same checks and load as an import, and
  its media go to the bucket. The service refuses to start with it on outside local development
  and the dev environment. Its `package.json` holds a hash of `items.json`, so after changing the
  items, update the hash (`shasum -a 256 src/fixtures/content/items.json`); the seed tests fail
  until it matches.
- Which version is active is held in one document in the `contentState` collection, so switching
  versions is a single write. At start-up the service moves any `active` flag left on a version by
  an earlier release into it, and drops the flag's index.
- Floci's start-up script, [compose/floci/start.d/](./compose/floci/start.d/), creates the
  versioned `innovation-hub-media` bucket with one made-up image, `fixtures/sample.jpg`.
- The backend is the only service that writes to the media bucket: media files under `media/`, at
  a key made from their contents, and uploaded content packages under `imports/`. `MEDIA_BUCKET`
  names the bucket, and locally `MEDIA_LOCAL_ENDPOINT` points at the emulator (`http://floci:4566`
  from the container).
- Content packages are uploaded through CDP's uploader, which scans them before they reach the
  bucket. Only the backend calls the uploader, at `UPLOADER_URL`; a package is a zip of at most
  100 MB. See [Uploading content packages](#uploading-content-packages).
- Imports of content packages are kept in the `contentImports` collection for 90 days. Only one is
  open at a time, and checking and loading run under the `content-import` lock, so a version left
  half-built by a stopped service is marked failed before the next import.

Never load real content into a committed file: this repo is public.

### Uploading content packages

The stack runs [CDP's uploader](https://github.com/DEFRA/cdp-uploader) on port 7337, as CDP does
in its environments, with its mock virus scanner in place of the real one:

1. The backend asks the uploader to start an upload (`POST /content/imports`). Locally the
   uploader answers with an absolute upload address on <http://localhost:7337>; in CDP it is
   relative, on the admin service's own address.
2. The admin service's form posts the file there. The uploader keeps it in its quarantine bucket,
   then redirects the browser to the admin service's `/content/import/uploaded`.
3. The mock scanner gives its answer after 3 seconds. A clean file is moved to the media bucket
   under `imports/`; a file whose name contains `virus` is rejected with `FILE_VIRUS`, as a real
   virus would be.
4. Reading the import (`GET /content/imports/{importId}`) asks the uploader for the result.

Floci's start-up script creates what the uploader needs: its quarantine bucket, its queues and its
session table. The uploader may only deliver to the media bucket (`CONSUMER_BUCKETS`).

If your stack was started before the uploader was added, add it with:

```bash
docker compose up -d cdp-uploader innovation-hub-backend
```

Floci keeps its data in its container, so recreating it loses media the backend wrote: its
start-up script makes the buckets and queues again, but not those files. Remove MongoDB's data as
well (`docker compose down -v`) so the backend seeds its made-up content, with its media, again.

### Development service token

In CDP, the frontend and admin service prove who they are with AWS web identity tokens. Local AWS
emulators cannot issue them, so locally a shared made-up token stands in:

- `SERVICE_AUTH_DEVELOPMENT_TOKEN: local-development-token` in [compose.yml](./compose.yml) turns
  the switch on. Callers send `Authorization: Bearer local-development-token`; the frontend and
  admin service send it when their `BACKEND_DEVELOPMENT_TOKEN` is set to the same value.
- The service refuses to start with it set in any CDP environment, so it cannot reach dev or
  production.

```bash
curl -H 'Authorization: Bearer local-development-token' localhost:3001/content/active
```

Routes that act for a person also need their Entra access token in `x-user-token`; the frontend
and admin service forward it after sign-in.

## Local development

### Setup

Install application dependencies:

```bash
npm install
```

### Git hooks

Install git hooks (optional)

```bash
npm run git:hooks
```

### Development

To run the application in `development` mode run:

```bash
npm run dev
```

### Testing

To test the application run:

```bash
npm run test
```

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json).
To view them in your command line run:

```bash
npm run
```

### Update dependencies

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

## API endpoints

| Endpoint                                  | Needs                                 | Description                                                                    |
| :---------------------------------------- | :------------------------------------ | :----------------------------------------------------------------------------- |
| `GET: /health`                            | Nothing                               | Health                                                                         |
| `GET: /content/active`                    | Service token                         | The active content version                                                     |
| `GET: /content/versions`                  | Service token, user token, admin role | The kept versions, newest first, the active one marked, with who imported each |
| `GET: /content/items/{kind}`              | Service token                         | Every item of a kind in the active version, in order                           |
| `GET: /content/items/{kind}/{key}`        | Service token                         | One item of the active version                                                 |
| `GET: /content/paths/{path*}`             | Service token                         | The item at a page address, or where an old address now leads                  |
| `GET: /content/view`                      | Service token                         | What one page needs, from one version: `path`, `item` and `kind` (up to 20)    |
| `GET: /content/media/{path*}`             | Service token                         | Where a media file of the active version is stored                             |
| `POST: /content/imports`                  | Service token, user token, admin role | Starts an upload of a content package through the uploader                     |
| `GET: /content/imports`                   | Service token, user token, admin role | Recent imports, newest first                                                   |
| `GET: /content/imports/{importId}`        | Service token, user token, admin role | An import, following its virus scan                                            |
| `POST: /content/imports/{importId}/start` | Service token, user token, admin role | Starts a ready import, and audits it                                           |
| `POST: /people/search`                    | Service token, user token, admin role | People who have signed in with an email, and audits it                         |
| `POST: /people/sign-ins`                  | Service token, user token and role    | Records a person's sign-in to a service                                        |
| `POST: /sessions/revocations`             | Service token, user token, admin role | Ends a person's sessions in every service, and audits it                       |
| `GET: /sessions/revocations/{oid}`        | Service token                         | When a person's sessions were last ended, or 404                               |

### Reading a page's content

The frontend reads each page in one call, `GET /content/view`, so every part of the page comes
from the same content version. The query can hold:

- `path`: the page's address, such as `/experiment/some-key`. The home page is `/`.
- `item`: an item the page names, as `kind/key`. Repeat it for each item, up to 20.
- `kind`: a kind the page lists whole. Repeat it for each kind, up to 20.

It needs at least one of them, and answers:

```json
{
  "version": { "id": "…", "contentDate": "2026-01-01T00:00:00.000Z" },
  "page": { "kind": "…", "key": "…", "data": {}, "media": {} },
  "items": { "kind/key": { "…": "…" } },
  "kinds": { "kind": [{ "…": "…" }] }
}
```

- `page` is there only when `path` was asked for. Every item comes with its `media` map, so a
  page needs no call per file, and each kind's items are in their order.
- `version.contentDate` is the date of the content itself, from its package (or, for a version
  imported before versions kept it, when it was imported). Pages use it for dates in their copy,
  such as the current year, so a page does not change with the clock.
- An old address of today's site answers `{ "version": …, "redirectTo": "/new-address" }`
  instead.
- An address that is neither current nor old answers 404, and so does a request when no version
  is active.

### The content model

Each kind of item has its schema in [src/content/kinds/](./src/content/kinds/). The import and
the seed check every item against it before loading, and refuse the whole package if any item
fails.

Pages are items of kind `page`, whose `data` holds their copy as `text`, `prose` and `media`.
[page-shapes.js](./src/content/kinds/page-shapes.js) lists, for each page key, the names its copy
must hold: the contract between the frontend's templates and the content. A page item must have
every name its page lists, and may have more; a page key not listed there is refused. When a
template comes to need a new piece of copy, add its name here and to the made-up fixture, so a
package without it is refused at import rather than failing in front of a reader.

Some fields an experiment can hold for the pages:

- `printHeadings`: headings that the printed pack uses in place of the page's, for some sections.
- `smallestExperiment.steps`: the smallest experiment as phases. Its `condition`, what to do once
  the phases are done, is a list of paragraphs: the page runs them together; the printed pack
  keeps them apart.

## Development helpers

### MongoDB Locks

If you require a write lock for Mongo you can acquire it via `server.locker` or `request.locker`:

```javascript
async function doStuff(server) {
  const lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  try {
    // do stuff
  } finally {
    await lock.free()
  }
}
```

Keep it small and atomic.

You may use **using** for the lock resource management.
Note test coverage reports do not like that syntax.

```javascript
async function doStuff(server) {
  await using lock = await server.locker.lock('unique-resource-name')

  if (!lock) {
    // Lock unavailable
    return
  }

  // do stuff

  // lock automatically released
}
```

Helper methods are also available in `/src/helpers/mongo-lock.js`.

### Proxy

We are using forward-proxy which is set up by default. Services are automatically configured with the proxy environment variables when deployed.

Node.js 24 uses these variables to route outbound HTTP(S) requests through the proxy:

NODE_USE_ENV_PROXY=1
HTTPS_PROXY=...
NO_PROXY=...

No additional proxy configuration is required in the service.

## Docker

Build:

```bash
docker build --no-cache --tag innovation-hub-backend .
```

Run:

```bash
docker run -e PORT=3001 -p 3001:3001 innovation-hub-backend
```

### Docker Compose

A local environment with:

- Floci for AWS services (S3, SQS, SNS, DynamoDB etc)
- CDP's uploader, with its mock virus scanner
- Redis
- MongoDB
- The sign-in stub
- This service.

See [Local stack](#local-stack) for how to use it with the frontend and admin service.

```bash
docker compose up --build -d
```

Mock AWS resources can be created when Floci starts up by editing the scripts in `./compose/floci/start.d/`.
MongoDB records can also be created when Mongo starts by editing the scripts in `./compose/mongo/`.

### Dependabot

We have added an example dependabot configuration file to the repository. You can enable it by renaming
the [.github/example.dependabot.yml](.github/example.dependabot.yml) to `.github/dependabot.yml`

### SonarCloud

Instructions for setting up SonarCloud can be found in [sonar-project.properties](./sonar-project.properties)

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
