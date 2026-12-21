import { getHomepageInfo, getRoleOptions } from '../services/public.service.js';
import { sendSuccess } from '../utils/apiResponse.js';

/**
 * GET /api/public/homepage
 * Public endpoint returning homepage platform information and role options.
 */
export const getHomepage = async (_req, res, next) => {
  try {
    const homepageData = await getHomepageInfo();
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Public homepage information retrieved successfully',
      data: homepageData,
    });
  } catch (error) {
    return next(error);
  }
};

/**
 * GET /api/public/roles
 * Public endpoint returning the four platform role options.
 */
export const getRoles = async (_req, res, next) => {
  try {
    const roles = await getRoleOptions();
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Platform roles retrieved successfully',
      data: { roles },
    });
  } catch (error) {
    return next(error);
  }
};
