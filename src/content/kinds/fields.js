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
