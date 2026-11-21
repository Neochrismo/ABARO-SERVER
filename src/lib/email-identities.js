import { z } from 'zod';

function mailbox(value, setting) {
  if (typeof value !== 'string' || /[\r\n]/.test(value)) {
    throw new Error(`Configure a valid ${setting} email address.`);
  }
  const text = value.trim();
  const match = /^(?:[^<>]+<([^<>\s]+)>|([^<>\s]+))$/.exec(text);
  const address = match?.[1] || match?.[2];
  if (!z.email().safeParse(address).success) {
    throw new Error(`Configure a valid ${setting} email address.`);
  }
  return text;
}

export function validateEmailIdentities(env) {
  mailbox(env.EMAIL_FROM, 'EMAIL_FROM');
  if (env.EMAIL_ORDERS_FROM) mailbox(env.EMAIL_ORDERS_FROM, 'EMAIL_ORDERS_FROM');
  if (env.EMAIL_REPLY_TO) mailbox(env.EMAIL_REPLY_TO, 'EMAIL_REPLY_TO');
}

export function emailIdentity(row, env) {
  const payload = typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload;
  const isOrder = row.kind === 'UPDATE' && payload?.emailCategory === 'ORDER';
  return {
    from: mailbox(isOrder && env.EMAIL_ORDERS_FROM ? env.EMAIL_ORDERS_FROM : env.EMAIL_FROM, isOrder && env.EMAIL_ORDERS_FROM ? 'EMAIL_ORDERS_FROM' : 'EMAIL_FROM'),
    ...(env.EMAIL_REPLY_TO ? { reply_to: mailbox(env.EMAIL_REPLY_TO, 'EMAIL_REPLY_TO') } : {}),
  };
}
