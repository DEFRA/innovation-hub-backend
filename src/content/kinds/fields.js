import Joi from 'joi'

/**
 * Field types shared by the kinds of content. They describe structure only: the content itself
 * never lives in this repo.
 */

// Each field's `form` meta says how an editor's form treats it (content/entry-form.js): `prose`,
// `media`, or `code`, which the site's own templates and styles depend on, so it is kept as it is.

// A page's own address: `/`, or lower-case segments of letters, digits and hyphens.
export const pagePath = Joi.string()
  .pattern(/^\/(?:[a-z0-9-]+(?:\/[a-z0-9-]+)*)?$/)
  .messages({
    'string.pattern.base':
      '{{#label}} must be a path of lower-case letters, digits and hyphens, such as /experiment/an-example'
  })

// A media file in the package, by its path under media/. Each segment must be a real name: no
// empty, `.` or `..` segments, no backslashes and no control characters.
export const mediaPath = Joi.string()
  .max(500)
  .custom((value, helpers) => {
    const segments = value.split('/')
    const valid =
      segments[0] === 'media' &&
      segments.length > 1 &&
      segments.slice(1).every(
        (segment) =>
          segment !== '' &&
          segment !== '.' &&
          segment !== '..' &&
          !segment.includes('\\') &&
          ![...segment].some((character) => {
            const code = character.charCodeAt(0)
            return code < 32 || code === 127
          })
      )
    return valid ? value : helpers.error('string.mediaPath')
  })
  .messages({
    'string.mediaPath':
      '{{#label}} must be the path of a file under media/, such as media/images/an-example.png'
  })
  .meta({ form: 'media' })

// The name of a field within an item, such as `heading` or `introText`.
export const fieldName = /^[a-z][a-zA-Z0-9]{0,63}$/

// Plain text: one or more characters, shown as written.
export const text = Joi.string().min(1)

// A short identifier the site uses to choose how something looks, such as a colour or a card
// variant: lower-case letters, digits and hyphens.
export const token = Joi.string()
  .pattern(/^[a-z0-9-]{1,64}$/)
  .meta({ form: 'code' })

// One of the site's own colours, which the frontend's stylesheet has a class for: content names
// a colour, never a value
export const siteColours = [
  'coral',
  'orange',
  'yellow',
  'cyan',
  'blue',
  'green',
  'pink',
  'lavender',
  'cream',
  'offwhite'
]
export const colour = Joi.string()
  .valid(...siteColours)
  .meta({ form: 'code' })

// Looks a page takes from the stylesheet, each the name of a `look-<name>` class its template adds
export const looks = Joi.array()
  .items(token)
  .min(1)
  .unique()
  .meta({ form: 'code' })

// A line drawing, as an SVG file, which the page draws inline so the site's styles colour it.
export const illustration = mediaPath
  .pattern(/\.svg$/)
  .messages({ 'string.pattern.base': '{{#label}} must be an SVG drawing' })

// A video: the MP4, the still shown until it plays, and its captions. Every media file an item
// shows is named in the item, so the package carries it and each kept version keeps it.
export const video = {
  media: mediaPath
    .pattern(/\.mp4$/)
    .required()
    .messages({ 'string.pattern.base': '{{#label}} must be an MP4 video' }),
  poster: mediaPath.pattern(/\.(jpe?g|png|webp)$/).messages({
    'string.pattern.base': '{{#label}} must be a JPEG, PNG or WebP image'
  }),
  captions: mediaPath.pattern(/\.vtt$/).messages({
    'string.pattern.base': '{{#label}} must be a WebVTT captions file'
  })
}

// An idea's number, shared by the original experiments, the curated ones and every list about
// them, and shown on pages.
export const ideaNumber = Joi.number().integer().min(1).max(999)

/** A kind with a name and nothing else, kept in order, such as a tag or a horizon. */
export const nameOnly = {
  path: 'forbidden',
  data: Joi.object({ name: text.required() })
}
