import dotenv from 'dotenv'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  sequelize,
  Group,
  User,
  Bus,
  Route,
  Stop,
  RouteStop,
  Trip,
  ScheduleRoute,
  BusSchedule,
} from '../models/index.js'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
dotenv.config({ path: path.resolve(__dirname, '../.env') })

async function seedDmsTest() {
  try {
    await sequelize.authenticate()
    console.log('Connected to database.')

    // 1. Create DMS Group
    const [dmsGroup] = await Group.findOrCreate({
      where: { name: 'DMS' },
      defaults: {
        name: 'DMS',
        description: 'DMS Ernakulam Test Fleet',
        status: 'active',
      },
    })
    console.log('Group:', dmsGroup.name)

    // 2. Create Staff & Managers for DMS
    const staffData = [
      { full_name: 'Arun Menon (DMS Manager)', email: 'arun.manager@dms.test', phone: '9847000101', role: 'manager' },
      { full_name: 'Suresh Nair (DMS Manager)', email: 'suresh.manager@dms.test', phone: '9847000102', role: 'manager' },
      { full_name: 'Rahul K (DMS Driver 1)', email: 'rahul.driver@dms.test', phone: '9847000201', role: 'driver' },
      { full_name: 'Manu V (DMS Driver 2)', email: 'manu.driver@dms.test', phone: '9847000202', role: 'driver' },
      { full_name: 'Kiran S (DMS Conductor 1)', email: 'kiran.conductor@dms.test', phone: '9847000301', role: 'conductor' },
      { full_name: 'Deepak P (DMS Conductor 2)', email: 'deepak.conductor@dms.test', phone: '9847000302', role: 'conductor' },
    ]

    const staff = {}
    for (const s of staffData) {
      const [user] = await User.findOrCreate({
        where: { email: s.email },
        defaults: {
          ...s,
          password: 'Dms@1234',
          status: 'active',
          group_id: dmsGroup.id,
        },
      })
      staff[s.email] = user
    }
    console.log('Staff & managers ready.')

    // 3. Create Ernakulam Routes & Stops
    const routesConfig = [
      {
        name: 'Vyttila Hub - Aluva',
        code: 'EKM-DMS-01',
        estimatedDuration: '55 mins',
        distance: 21.5,
        routeType: 'outbound',
        stops: [
          { name: 'Vyttila Mobility Hub', nameMl: 'വൈറ്റില മൊബിലിറ്റി ഹബ്', latitude: 9.9673, longitude: 76.3186 },
          { name: 'Palarivattom', nameMl: 'പാലാരിവട്ടം', latitude: 10.0014, longitude: 76.3056 },
          { name: 'Edappally', nameMl: 'ഇടപ്പള്ളി', latitude: 10.0261, longitude: 76.3125 },
          { name: 'Kalamassery', nameMl: 'കളമശ്ശേരി', latitude: 10.0531, longitude: 76.3220 },
          { name: 'Aluva', nameMl: 'ആലുവ', latitude: 10.1004, longitude: 76.3570 },
        ],
      },
      {
        name: 'Fort Kochi - Kakkanad Infopark',
        code: 'EKM-DMS-02',
        estimatedDuration: '65 mins',
        distance: 24.0,
        routeType: 'outbound',
        stops: [
          { name: 'Fort Kochi', nameMl: 'ഫോർട്ട് കൊച്ചി', latitude: 9.9658, longitude: 76.2421 },
          { name: 'MG Road Ernakulam', nameMl: 'എം.ജി. റോഡ്', latitude: 9.9727, longitude: 76.2854 },
          { name: 'Kaloor', nameMl: 'കലൂർ', latitude: 9.9950, longitude: 76.2916 },
          { name: 'Kakkanad', nameMl: 'കാക്കനാട്', latitude: 10.0159, longitude: 76.3419 },
          { name: 'Infopark Kochi', nameMl: 'ഇൻഫോപാർക്ക്', latitude: 10.0102, longitude: 76.3612 },
        ],
      },
    ]

    const createdRoutes = []
    for (const rc of routesConfig) {
      const [route] = await Route.findOrCreate({
        where: { code: rc.code },
        defaults: {
          name: rc.name,
          code: rc.code,
          estimatedDuration: rc.estimatedDuration,
          distance: rc.distance,
          routeType: rc.routeType,
          status: 'active',
        },
      })

      for (let i = 0; i < rc.stops.length; i++) {
        const st = rc.stops[i]
        const [stop] = await Stop.findOrCreate({
          where: { name: st.name },
          defaults: {
            name: st.name,
            nameMl: st.nameMl,
            latitude: st.latitude,
            longitude: st.longitude,
          },
        })
        await RouteStop.findOrCreate({
          where: { routeId: route.id, stopId: stop.id },
          defaults: { sequenceOrder: i + 1 },
        })
      }
      createdRoutes.push(route)
    }
    console.log('Ernakulam routes & stops ready.')

    // 4. Create 2 Buses in DMS Group
    const busesConfig = [
      {
        regNumber: 'KL-07-DMS-101',
        displayName: 'DMS Express 1',
        simNumber: '9847100101',
        busType: 'AC',
        contactName: 'Arun Menon',
        contactNumber: '9847000101',
        busId: 'DMS101',
        routeId: createdRoutes[0].id,
        managedBy: staff['arun.manager@dms.test'].id,
      },
      {
        regNumber: 'KL-07-DMS-102',
        displayName: 'DMS Express 2',
        simNumber: '9847100102',
        busType: 'Non-AC',
        contactName: 'Suresh Nair',
        contactNumber: '9847000102',
        busId: 'DMS102',
        routeId: createdRoutes[1].id,
        managedBy: staff['suresh.manager@dms.test'].id,
      },
    ]

    const createdBuses = []
    for (const bc of busesConfig) {
      const [bus] = await Bus.findOrCreate({
        where: { regNumber: bc.regNumber },
        defaults: {
          ...bc,
          status: 'online',
          groupId: dmsGroup.id,
        },
      })
      createdBuses.push(bus)
    }
    console.log('2 DMS buses ready.')

    // 5. Create Trips and link to Buses & Routes
    const tripsConfig = [
      { name: 'DMS Morning Trip 1 (Vyttila - Aluva)', startTime: '08:00:00', endTime: '09:00:00', bus: createdBuses[0], route: createdRoutes[0] },
      { name: 'DMS Morning Trip 2 (Fort Kochi - Infopark)', startTime: '08:30:00', endTime: '09:35:00', bus: createdBuses[1], route: createdRoutes[1] },
    ]

    for (const tc of tripsConfig) {
      const [trip] = await Trip.findOrCreate({
        where: { name: tc.name },
        defaults: {
          name: tc.name,
          description: 'Ernakulam test trip for DMS',
          status: 'active',
          startTime: tc.startTime,
          endTime: tc.endTime,
        },
      })
      await ScheduleRoute.findOrCreate({
        where: { scheduleId: trip.id, routeId: tc.route.id },
        defaults: { sequenceOrder: 1 },
      })
      await BusSchedule.findOrCreate({
        where: { busId: tc.bus.id, scheduleId: trip.id },
      })
    }

    console.log('✅ DMS Ernakulam test data seeded successfully!')
    process.exit(0)
  } catch (err) {
    console.error('Seed failed:', err)
    process.exit(1)
  }
}

seedDmsTest()
