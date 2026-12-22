import Joi from 'joi'

/**
 * Field types shared by the kinds of content. They describe structure only: the content itself
 * never lives in this repo.
 */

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

// The name of a field within an item, such as `heading` or `introText`.
export const fieldName = /^[a-z][a-zA-Z0-9]{0,63}$/

// Plain text: one or more characters, shown as written.
export const text = Joi.string().min(1)

// A short identifier the site uses to choose how something looks or which drawing to show, such
// as a colour, a card variant or an illustration: lower-case letters, digits and hyphens.
export const token = Joi.string().pattern(/^[a-z0-9-]{1,64}$/)

// An idea's number, shared by the original experiments, the curated ones and every list about
// them, and shown on pages.
export const ideaNumber = Joi.number().integer().min(1).max(999)

/** A kind with a name and nothing else, kept in order: a tag, a horizon or a capability. */
export const nameOnly = {
  path: 'forbidden',
  data: Joi.object({ name: text.required() })
}
