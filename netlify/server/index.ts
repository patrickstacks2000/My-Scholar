import type { Config } from '@netlify/server';
import { createMyScholarServer } from '../../server.ts';

export default createMyScholarServer();

export const config: Config = { path: '/api/*' };
