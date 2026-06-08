import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import roomsRouter from "./rooms";
import bookingsRouter from "./bookings";
import adminRouter from "./admin";
import setupConfigsRouter from "./setupConfigs";
import equipmentItemsRouter from "./equipmentItems";
import refreshmentItemsRouter from "./refreshmentItems";
import directoryRouter from "./directory";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(roomsRouter);
router.use(bookingsRouter);
router.use(adminRouter);
router.use(setupConfigsRouter);
router.use(equipmentItemsRouter);
router.use(refreshmentItemsRouter);
router.use(directoryRouter);

export default router;
