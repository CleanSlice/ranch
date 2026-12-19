import { describe, expect, test } from 'bun:test'
import {
  VIEWABLE_TYPES,
  bareType,
  isViewableImage,
  isViewableText,
  isViewableType,
} from './viewableTypes'

describe('the types a console shows from a blob address', () => {
  test('are the eight the API sends under their own type', () => {
    expect([...VIEWABLE_TYPES].sort()).toEqual([
      'application/pdf',
      'image/gif',
      'image/jpeg',
      'image/png',
      'image/webp',
      'text/csv',
      'text/markdown',
      'text/plain',
    ])
  })

  test('a type is read whatever its case and parameters', () => {
    expect(bareType(' Text/Plain ; charset=utf-8')).toBe('text/plain')
    expect(isViewableType('TEXT/MARKDOWN; charset=utf-8')).toBe(true)
    expect(isViewableType('image/PNG')).toBe(true)
  })

  test('a document that runs script is not viewable, whatever family it is in', () => {
    for (const type of [
      'text/html',
      'text/html; charset=utf-8',
      'application/xhtml+xml',
      'image/svg+xml',
      'text/xml',
      'application/xml',
      'text/javascript',
      'text/css',
    ]) {
      expect(isViewableType(type)).toBe(false)
      expect(isViewableImage(type)).toBe(false)
      expect(isViewableText(type)).toBe(false)
    }
  })

  test('a type the API sends as a download is not viewable', () => {
    for (const type of [
      'application/octet-stream',
      'application/json',
      'application/zip',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'image/bmp',
      'image/x-icon',
      '',
      null,
      undefined,
    ]) {
      expect(isViewableType(type)).toBe(false)
    }
  })

  test('only raster images are drawn', () => {
    for (const type of ['image/png', 'image/jpeg', 'image/gif', 'image/webp']) {
      expect(isViewableImage(type)).toBe(true)
    }
    expect(isViewableImage('application/pdf')).toBe(false)
    expect(isViewableImage('text/plain')).toBe(false)
  })

  test('only plain text, Markdown and CSV are read as text', () => {
    for (const type of ['text/plain', 'text/markdown', 'text/csv']) {
      expect(isViewableText(type)).toBe(true)
    }
    expect(isViewableText('application/pdf')).toBe(false)
    expect(isViewableText('image/png')).toBe(false)
  })
})
