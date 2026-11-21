import { networkInterfaces } from 'node:os';
function privateAddress(address) {
  return /^10\./.test(address) || /^192\.168\./.test(address) || /^172\.(1[6-9]|2[0-9]|3[01])\./.test(address);
}
export function frontendOrigins(env = process.env, interfaces = networkInterfaces()) {
  const origins = new Set((env.FRONTEND_ORIGINS || 'http://localhost:5173,http://localhost:3000')
  .split(',')
  .map((v) => v
  .trim())
  .filter(Boolean));
  if (env.NODE_ENV !== 'production') {
    for (const host of ['localhost', '127.0.0.1', ...Object
      .values(interfaces)
      .flat()
      .filter((r) => r && r.family === 'IPv4' && !r.internal && privateAddress(r.address))
      .map((r) => r.address)]) {
      for (const protocol of ['http','https']) origins.add(`${protocol}://${host}:5173`);
    }
  }
  return [...origins];
}
