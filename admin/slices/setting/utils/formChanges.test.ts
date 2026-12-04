import { describe, expect, test } from 'bun:test';
import { formChanges, formKey, type IFormField } from './formChanges';

const plain = (name: string): IFormField => ({
  group: 'integrations',
  name,
  secret: false,
});
const secret = (name: string): IFormField => ({
  group: 'integrations',
  name,
  secret: true,
});

const FIELDS = [plain('s3_bucket'), plain('aws_region'), secret('aws_secret_access_key')];

describe('formChanges', () => {
  test('an untouched form with nothing stored sends nothing', () => {
    const typed = {
      [formKey('integrations', 's3_bucket')]: '',
      [formKey('integrations', 'aws_region')]: '',
      [formKey('integrations', 'aws_secret_access_key')]: '',
    };
    expect(formChanges(FIELDS, {}, typed)).toEqual([]);
  });

  test('an untouched form with stored values sends nothing', () => {
    const stored = { 'integrations.s3_bucket': 'data', 'integrations.aws_region': 'us-east-1' };
    const typed = { ...stored, 'integrations.aws_secret_access_key': '' };
    expect(formChanges(FIELDS, stored, typed)).toEqual([]);
  });

  test('a changed plain field is one write', () => {
    const stored = { 'integrations.s3_bucket': 'data' };
    const typed = { 'integrations.s3_bucket': 'other' };
    expect(formChanges(FIELDS, stored, typed)).toEqual([
      { group: 'integrations', name: 's3_bucket', value: 'other' },
    ]);
  });

  test('clearing a stored plain field is a write of the empty string', () => {
    const stored = { 'integrations.aws_region': 'us-east-1' };
    const typed = { 'integrations.aws_region': '' };
    expect(formChanges(FIELDS, stored, typed)).toEqual([
      { group: 'integrations', name: 'aws_region', value: '' },
    ]);
  });

  test('an empty secret keeps what is stored and sends nothing', () => {
    const typed = { 'integrations.aws_secret_access_key': '   ' };
    expect(formChanges(FIELDS, {}, typed)).toEqual([]);
  });

  test('a typed secret is a write, as typed', () => {
    const typed = { 'integrations.aws_secret_access_key': 'minioadmin' };
    expect(formChanges(FIELDS, {}, typed)).toEqual([
      { group: 'integrations', name: 'aws_secret_access_key', value: 'minioadmin' },
    ]);
  });

  test('a toggle left at its unsaved default sends nothing', () => {
    // The form shows an unset toggle as on and keeps '' for it until touched.
    const toggle: IFormField = { group: 'bridle', name: 'enabled', secret: false };
    expect(formChanges([toggle], {}, { 'bridle.enabled': '' })).toEqual([]);
    expect(formChanges([toggle], {}, { 'bridle.enabled': 'false' })).toEqual([
      { group: 'bridle', name: 'enabled', value: 'false' },
    ]);
  });

  test('a field the form never rendered counts as empty', () => {
    expect(formChanges(FIELDS, { 'integrations.s3_bucket': 'data' }, {})).toEqual([
      { group: 'integrations', name: 's3_bucket', value: '' },
    ]);
  });
});
