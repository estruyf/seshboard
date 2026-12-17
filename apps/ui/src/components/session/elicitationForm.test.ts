import { describe, expect, it } from 'vitest';
import type { ElicitationField } from '@seshboard/protocol/client';
import { formAnswer, initialValues } from './elicitationForm.ts';

const field = (key: string, kind: ElicitationField['kind'], extra: Partial<ElicitationField> = {}): ElicitationField => ({ key, label: key, description: null, kind, required: false, default: null, ...extra });

describe('elicitation form', () => {
  const fields = [field('name', 'text', { required: true, default: 'Ada' }), field('count', 'integer'), field('ratio', 'number'), field('urgent', 'boolean'), field('size', 'choice', { options: [{ value: 's', label: 'Small' }] })];

  it('starts from the server’s defaults', () => {
    expect(initialValues(fields)).toEqual({ name: 'Ada', count: '', ratio: '', urgent: false, size: '' });
  });

  it('sends numbers as numbers and leaves out empty optional fields', () => {
    expect(formAnswer(fields, { name: 'Ada', count: '3', ratio: '0.5', urgent: true, size: '' })).toEqual({ content: { name: 'Ada', count: 3, ratio: 0.5, urgent: true } });
  });

  it('says what is missing or wrong', () => {
    expect(formAnswer(fields, { name: ' ', count: '', ratio: '', urgent: false, size: '' })).toEqual({ problem: 'Fill in name.' });
    expect(formAnswer(fields, { name: 'x', count: '1.5', ratio: '', urgent: false, size: '' })).toEqual({ problem: 'count must be a whole number.' });
    expect(formAnswer(fields, { name: 'x', count: '', ratio: 'abc', urgent: false, size: '' })).toEqual({ problem: 'ratio must be a number.' });
  });
});
