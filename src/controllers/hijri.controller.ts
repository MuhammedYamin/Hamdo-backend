import type { Request, Response } from 'express';
import { getCalendarService } from '../services/hijri.service.js';

export const getCalendar = async (req: Request, res: Response) => {
  try {
    const { month, year, lat, lng } = req.query;
    console.log("Passed 1");


    if (!month || !year || !lat || !lng) {
      console.log("Missing required parameters");
      return res.status(400).json({
        error: "Missing required parameters (month, year, lat, lng)"
      });
    }

    const data = await getCalendarService({
      month: String(month),
      year: String(year),
      lat: String(lat),
      lng: String(lng)
    });

    return res.json(data);

  } catch (error) {
    console.error("Controller Error:", error);
    return res.status(500).json({
      error: "Service temporarily unavailable"
    });
  }
};