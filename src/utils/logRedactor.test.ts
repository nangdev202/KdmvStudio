import { describe, expect, it } from 'vitest';
import { redactLogValue } from './logRedactor';

describe('renderer log redaction',()=>{
  it('masks key fields, bearer values, and secrets embedded in messages',()=>{
    const safe=redactLogValue({apiKey:'abc-secret',authorization:'Bearer abc.def',message:'request failed Bearer live.token'});
    expect(JSON.stringify(safe)).not.toMatch(/abc-secret|abc\.def|live\.token/);
    expect(JSON.stringify(safe)).toContain('[REDACTED]');
  });
  it('redacts Error messages too',()=>expect((redactLogValue(new Error('Authorization: Bearer hidden.token')) as Error).message).not.toContain('hidden.token'));
});
