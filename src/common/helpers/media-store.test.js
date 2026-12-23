import { Readable } from 'node:stream'
import {
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand
} from '@aws-sdk/client-s3'

import {
  createMediaStore,
  createS3Client,
  getMediaStore,
  mediaKey
} from './media-store.js'

const notFound = () =>
  Object.assign(new Error('Not Found'), {
    name: 'NotFound',
    $metadata: { httpStatusCode: 404 }
  })

// A stand-in S3 client that records the commands sent to it.
function fakeClient(respond = () => ({})) {
  const sent = []
  return {
    sent,
    send: vi.fn(async (command) => {
      sent.push(command)
      return respond(command)
    })
  }
}

describe('#createS3Client', () => {
  test('locally, uses the S3 emulator by path, with made-up credentials', async () => {
    const client = createS3Client({
      cdpEnvironment: 'local',
      region: 'eu-west-2',
      localEndpoint: 'http://localhost:4566'
    })
    const endpoint = await client.config.endpoint()

    expect(`${endpoint.protocol}//${endpoint.hostname}:${endpoint.port}`).toBe(
      'http://localhost:4566'
    )
    expect(client.config.forcePathStyle).toBe(true)
    expect(await client.config.credentials()).toMatchObject({
      accessKeyId: 'local'
    })
  })

  test("in CDP, uses AWS's own endpoint and the service's role", async () => {
    const client = createS3Client({
      cdpEnvironment: 'dev',
      region: 'eu-west-2',
      localEndpoint: 'http://localhost:4566'
    })

    expect(client.config.endpoint).toBeUndefined()
    expect(await client.config.region()).toBe('eu-west-2')
  })
})

describe('#mediaKey', () => {
  test('is the SHA-256 of the contents, with the extension in lower case', () => {
    expect(mediaKey(Buffer.from('made up'), 'media/images/A Photo.PNG')).toBe(
      'media/48168fa99cb7e014e77dbf4af79fc5b2a50caac8e820883ea7326f88bc713ac9.png'
    )
  })

  test('is the same for the same contents at another path, and has no extension when the path has none', () => {
    expect(mediaKey(Buffer.from('made up'), 'media/elsewhere/file')).toBe(
      'media/48168fa99cb7e014e77dbf4af79fc5b2a50caac8e820883ea7326f88bc713ac9'
    )
  })
})

describe('#createMediaStore', () => {
  const bucket = 'test-bucket'

  describe('putMediaFile', () => {
    test('writes a file that is not there yet', async () => {
      const client = fakeClient((command) => {
        if (command instanceof HeadObjectCommand) throw notFound()
        return {}
      })
      const store = createMediaStore({ client, bucket })

      expect(
        await store.putMediaFile({
          key: 'media/abc.png',
          contents: Buffer.from('made up'),
          contentType: 'image/png'
        })
      ).toEqual({ written: true })

      expect(client.sent[1]).toBeInstanceOf(PutObjectCommand)
      expect(client.sent[1].input).toEqual({
        Bucket: bucket,
        Key: 'media/abc.png',
        Body: Buffer.from('made up'),
        ContentType: 'image/png'
      })
    })

    test('skips a file that is already there', async () => {
      const client = fakeClient()
      const store = createMediaStore({ client, bucket })

      expect(
        await store.putMediaFile({
          key: 'media/abc.png',
          contents: Buffer.from('made up'),
          contentType: 'image/png'
        })
      ).toEqual({ written: false })
      expect(client.sent).toHaveLength(1)
      expect(client.sent[0]).toBeInstanceOf(HeadObjectCommand)
    })

    test('refuses a key outside media/', async () => {
      const store = createMediaStore({ client: fakeClient(), bucket })

      await expect(
        store.putMediaFile({
          key: 'imports/abc.zip',
          contents: Buffer.from(''),
          contentType: 'application/zip'
        })
      ).rejects.toThrow(/kept under media\//)
    })

    test('passes on any other error when checking for the file', async () => {
      const client = fakeClient(() => {
        throw Object.assign(new Error('Access Denied'), {
          name: 'AccessDenied'
        })
      })
      const store = createMediaStore({ client, bucket })

      await expect(
        store.putMediaFile({
          key: 'media/abc.png',
          contents: Buffer.from(''),
          contentType: 'image/png'
        })
      ).rejects.toThrow('Access Denied')
    })
  })

  describe('readPackage', () => {
    test('returns the uploaded package as a stream', async () => {
      const body = Readable.from(['made-up package'])
      const client = fakeClient(() => ({ Body: body }))
      const store = createMediaStore({ client, bucket })

      expect(await store.readPackage('imports/upload-1/file-1')).toBe(body)
      expect(client.sent[0]).toBeInstanceOf(GetObjectCommand)
      expect(client.sent[0].input).toEqual({
        Bucket: bucket,
        Key: 'imports/upload-1/file-1'
      })
    })

    test('refuses a key outside imports/', async () => {
      const store = createMediaStore({ client: fakeClient(), bucket })

      await expect(store.readPackage('media/abc.png')).rejects.toThrow(
        /arrive under imports\//
      )
    })
  })

  describe('readMediaFile', () => {
    test('returns the media file as a stream', async () => {
      const body = Readable.from(['<svg/>'])
      const client = fakeClient(() => ({ Body: body }))
      const store = createMediaStore({ client, bucket })

      expect(await store.readMediaFile('media/abc.svg')).toBe(body)
      expect(client.sent[0].input).toEqual({
        Bucket: bucket,
        Key: 'media/abc.svg'
      })
    })

    test('refuses a key outside media/', async () => {
      const store = createMediaStore({ client: fakeClient(), bucket })

      await expect(
        store.readMediaFile('imports/upload-1/file-1')
      ).rejects.toThrow(/kept under media\//)
    })
  })

  describe('deleteKeys', () => {
    test('deletes keys in batches of 1000', async () => {
      const client = fakeClient()
      const store = createMediaStore({ client, bucket })
      const keys = Array.from({ length: 1001 }, (_, i) => `media/${i}.png`)

      await store.deleteKeys(keys)

      expect(client.sent).toHaveLength(2)
      expect(client.sent[0]).toBeInstanceOf(DeleteObjectsCommand)
      expect(client.sent[0].input.Delete.Objects).toHaveLength(1000)
      expect(client.sent[1].input.Delete.Objects).toEqual([
        { Key: 'media/1000.png' }
      ])
    })

    test('does nothing with no keys', async () => {
      const client = fakeClient()

      await createMediaStore({ client, bucket }).deleteKeys([])

      expect(client.sent).toHaveLength(0)
    })

    test('throws when any key could not be deleted', async () => {
      const client = fakeClient(() => ({
        Errors: [{ Key: 'media/a.png', Code: 'AccessDenied' }]
      }))
      const store = createMediaStore({ client, bucket })

      await expect(store.deleteKeys(['media/a.png'])).rejects.toThrow(
        'Could not delete 1 of 1 keys: AccessDenied'
      )
    })
  })
})

describe('#getMediaStore', () => {
  test('is set up once, from config', () => {
    expect(getMediaStore()).toBe(getMediaStore())
  })
})
