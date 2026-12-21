import { Router } from 'express';
import { getHomepage, getRoles } from '../controllers/public.controller.js';

const router = Router();

router.get('/homepage', getHomepage);
router.get('/roles', getRoles);

export default router;
