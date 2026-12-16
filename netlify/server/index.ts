import type { Config } from '@netlify/server';
import { createAppServer } from '../../server.ts';

export const config: Config = { path: '/api/*' };
export default createAppServer().server;
