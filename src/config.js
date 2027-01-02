import convict from 'convict'
import convictFormatWithValidator from 'convict-format-with-validator'

import { convictValidateMongoUri } from '#/common/helpers/convict/validate-mongo-uri.js'

convict.addFormat(convictValidateMongoUri)
convict.addFormats(convictFormatWithValidator)

const isProduction = process.env.NODE_ENV === 'production'
const isTest = process.env.NODE_ENV === 'test'

export const config = convict({
  serviceVersion: {
    doc: 'The service version, this variable is injected into your docker container in CDP environments',
    format: String,
    nullable: true,
    default: null,
    env: 'SERVICE_VERSION'
  },
  host: {
    doc: 'The IP address to bind',
    format: 'ipaddress',
    default: '0.0.0.0',
    env: 'HOST'
  },
  port: {
    doc: 'The port to bind',
    format: 'port',
    default: 3001,
    env: 'PORT'
  },
  serviceName: {
    doc: 'Api Service Name',
    format: String,
    default: 'innovation-hub-backend'
  },
  cdpEnvironment: {
    doc: 'The CDP environment the app is running in. With the addition of "local" for local development',
    format: [
      'local',
      'infra-dev',
      'management',
      'dev',
      'test',
      'perf-test',
      'ext-test',
      'prod'
    ],
    default: 'local',
    env: 'ENVIRONMENT'
  },
  log: {
    isEnabled: {
      doc: 'Is logging enabled',
      format: Boolean,
      default: !isTest,
      env: 'LOG_ENABLED'
    },
    level: {
      doc: 'Logging level',
      format: ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'],
      default: 'info',
      env: 'LOG_LEVEL'
    },
    format: {
      doc: 'Format to output logs in',
      format: ['ecs', 'pino-pretty'],
      default: isProduction ? 'ecs' : 'pino-pretty',
      env: 'LOG_FORMAT'
    },
    redact: {
      doc: 'Log paths to redact',
      format: Array,
      default: isProduction
        ? ['req.headers.authorization', 'req.headers.cookie', 'res.headers']
        : ['req', 'res', 'responseTime']
    }
  },
  mongo: {
    mongoUrl: {
      doc: 'URI for mongodb',
      format: String,
      default: 'mongodb://127.0.0.1:27017/',
      env: 'MONGO_URI'
    },
    databaseName: {
      doc: 'database for mongodb',
      format: String,
      default: 'innovation-hub-backend',
      env: 'MONGO_DATABASE'
    },
    mongoOptions: {
      retryWrites: {
        doc: 'Enable Mongo write retries, overrides mongo URI when set.',
        format: Boolean,
        default: null,
        nullable: true,
        env: 'MONGO_RETRY_WRITES'
      },
      readPreference: {
        doc: 'Mongo read preference, overrides mongo URI when set.',
        format: [
          'primary',
          'primaryPreferred',
          'secondary',
          'secondaryPreferred',
          'nearest'
        ],
        default: null,
        nullable: true,
        env: 'MONGO_READ_PREFERENCE'
      }
    }
  },
  httpProxy: {
    doc: 'HTTP Proxy URL',
    format: String,
    nullable: true,
    default: null,
    env: 'HTTP_PROXY'
  },
  tracing: {
    header: {
      doc: 'CDP tracing header name',
      format: String,
      default: 'x-cdp-request-id',
      env: 'TRACING_HEADER'
    }
  },
  serviceAuth: {
    audience: {
      doc: 'Audience callers must set on their web identity token',
      format: String,
      default: 'innovation-hub-backend',
      env: 'SERVICE_AUTH_AUDIENCE'
    },
    issuer: {
      doc: 'Issuer of web identity tokens, set by CDP',
      format: String,
      nullable: true,
      default: null,
      env: 'CDP_JWT_ISSUER'
    },
    jwksUri: {
      doc: 'Public keys for web identity tokens, set by CDP',
      format: String,
      nullable: true,
      default: null,
      env: 'CDP_JWT_JWKS_URI'
    },
    awsAccount: {
      doc: 'AWS account of the calling services, set by CDP',
      format: String,
      nullable: true,
      default: null,
      env: 'AWS_ACCOUNT'
    },
    allowedCallers: {
      doc: 'Services allowed to call the backend',
      format: Array,
      default: ['innovation-hub-frontend', 'innovation-hub-admin'],
      env: 'SERVICE_AUTH_ALLOWED_CALLERS'
    },
    developmentToken: {
      doc: 'Local development only: a shared token used instead of web identity tokens, which local AWS emulators cannot issue. Refused in any CDP environment.',
      format: String,
      nullable: true,
      sensitive: true,
      default: null,
      env: 'SERVICE_AUTH_DEVELOPMENT_TOKEN'
    }
  },
  contentVersionsKept: {
    doc: 'How many complete content versions are kept after an import or a publish, besides the active one, so an admin can switch back to them',
    format: 'nat',
    default: 10,
    env: 'CONTENT_VERSIONS_KEPT'
  },
  findAnIdeaEnabled: {
    doc: 'Whether "Find an idea" is on: its routes, its filter lists and the cards\' values. Off in CDP until phase 2 is agreed. Set the same in the frontend and the admin service.',
    format: Boolean,
    default: false,
    env: 'FIND_AN_IDEA_ENABLED'
  },
  editThePackEnabled: {
    doc: 'Whether the rest of the pack can be edited in the service: its routes, and the switch that closes imports. Off in CDP until phase 2 is agreed. Set the same in the frontend and the admin service.',
    format: Boolean,
    default: false,
    env: 'EDIT_THE_PACK_ENABLED'
  },
  seedFixtures: {
    doc: 'Seed made-up fixture content at start-up. Local and dev only: the server refuses to start with it on elsewhere.',
    format: Boolean,
    default: false,
    env: 'SEED_FIXTURES'
  },
  uploader: {
    url: {
      doc: "CDP's uploader, which scans uploaded content packages before they reach the media bucket",
      format: String,
      default: 'http://localhost:7337',
      env: 'UPLOADER_URL'
    }
  },
  media: {
    bucket: {
      doc: 'S3 bucket the media and uploaded content packages are kept in. Only the backend writes to it',
      format: String,
      default: 'innovation-hub-media',
      env: 'MEDIA_BUCKET'
    },
    region: {
      doc: 'AWS region of the media bucket',
      format: String,
      default: 'eu-west-2',
      env: 'AWS_REGION'
    },
    localEndpoint: {
      doc: 'Local development only: the S3 emulator (Floci) the media is kept in',
      format: String,
      default: 'http://localhost:4566',
      env: 'MEDIA_LOCAL_ENDPOINT'
    }
  },
  userToken: {
    issuer: {
      doc: 'Issuer of the Entra access tokens callers forward. Defaults to the local sign-in stub.',
      format: String,
      default: 'http://localhost:8180/entra',
      env: 'USER_TOKEN_ISSUER'
    },
    jwksUri: {
      doc: 'Public keys for those tokens. Defaults to the local sign-in stub.',
      format: String,
      default: 'http://localhost:8180/entra/jwks',
      env: 'USER_TOKEN_JWKS_URI'
    },
    audience: {
      doc: "Audience of those tokens: the Hub's Entra app registration client ID",
      format: String,
      default: 'innovation-hub',
      env: 'USER_TOKEN_AUDIENCE'
    }
  }
})

config.validate({ allowed: 'strict' })
