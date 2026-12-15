import sequelize from '../config/database.js'
import User from './User.js'
import Group from './Group.js'
import Route from './Route.js'
import Schedule from './Schedule.js'
import ScheduleRoute from './ScheduleRoute.js'
import Bus from './Bus.js'
import Stop from './Stop.js'
import BusAssignment from './BusAssignment.js'
import BusSchedule from './BusSchedule.js'
import HistoricalEta from './HistoricalEta.js'
import EventLog from './EventLog.js'
import BrandSetting from './BrandSetting.js'
import BusApiKey from './BusApiKey.js'
import RouteStop from './RouteStop.js'
import State from './State.js'
import District from './District.js'
import Region from './Region.js'
import Ticket from './Ticket.js'
import Expense from './Expense.js'
import ShiftSummary from './ShiftSummary.js'
import BusStaff from './BusStaff.js'
import TripStopTime from './TripStopTime.js'

// Setup associations
Group.hasMany(User, {
  foreignKey: 'group_id',
  as: 'users',
  onDelete: 'SET NULL',
})

User.belongsTo(Group, {
  foreignKey: 'group_id',
  as: 'group',
})

Group.belongsTo(User, {
  foreignKey: 'ownerId',
  as: 'owner',
  onDelete: 'SET NULL',
  constraints: false,
})

Group.hasMany(Bus, {
  foreignKey: 'group_id',
  as: 'buses',
  onDelete: 'CASCADE',
})

Bus.belongsTo(Group, {
  foreignKey: 'group_id',
  as: 'group',
})

Route.hasMany(Bus, {
  foreignKey: 'route_id',
  as: 'buses',
  onDelete: 'SET NULL',
})

Bus.belongsTo(Route, {
  foreignKey: 'route_id',
  as: 'route',
})

// Transit specific associations - legacy one-to-many kept for migration compatibility
Route.hasMany(Stop, { foreignKey: 'route_id', as: 'legacyStops', onDelete: 'CASCADE' })
Stop.belongsTo(Route, { foreignKey: 'route_id', as: 'route' })

Route.belongsToMany(Stop, { through: RouteStop, foreignKey: 'route_id', otherKey: 'stop_id', as: 'stops' })
Stop.belongsToMany(Route, { through: RouteStop, foreignKey: 'stop_id', otherKey: 'route_id', as: 'routes' })

Route.hasMany(RouteStop, { foreignKey: 'route_id', as: 'routeStops', onDelete: 'CASCADE' })
RouteStop.belongsTo(Route, { foreignKey: 'route_id', as: 'route' })
Stop.hasMany(RouteStop, { foreignKey: 'stop_id', as: 'routeStops', onDelete: 'CASCADE' })
RouteStop.belongsTo(Stop, { foreignKey: 'stop_id', as: 'stop' })

Bus.hasMany(BusAssignment, { foreignKey: 'bus_id', as: 'assignments', onDelete: 'CASCADE' })
BusAssignment.belongsTo(Bus, { foreignKey: 'bus_id', as: 'bus' })

Stop.hasMany(BusAssignment, { foreignKey: 'stop_id', as: 'assignments', onDelete: 'CASCADE' })
BusAssignment.belongsTo(Stop, { foreignKey: 'stop_id', as: 'stop' })

Stop.hasMany(HistoricalEta, { foreignKey: 'from_stop_id', as: 'etasFrom', onDelete: 'CASCADE' })
Stop.hasMany(HistoricalEta, { foreignKey: 'to_stop_id', as: 'etasTo', onDelete: 'CASCADE' })
HistoricalEta.belongsTo(Stop, { foreignKey: 'from_stop_id', as: 'fromStop' })
HistoricalEta.belongsTo(Stop, { foreignKey: 'to_stop_id', as: 'toStop' })

// Master Data Associations
State.hasMany(District, { foreignKey: 'state_id', as: 'districts', onDelete: 'CASCADE' })
District.belongsTo(State, { foreignKey: 'state_id', as: 'state' })

Stop.belongsTo(State, { foreignKey: 'state_id', as: 'stateMaster' })
Stop.belongsTo(District, { foreignKey: 'district_id', as: 'districtMaster' })
Stop.belongsTo(Region, { foreignKey: 'region_id', as: 'regionMaster' })

State.hasMany(Stop, { foreignKey: 'state_id', as: 'stops' })
District.hasMany(Stop, { foreignKey: 'district_id', as: 'stops' })
Region.hasMany(Stop, { foreignKey: 'region_id', as: 'stops' })

Bus.hasMany(EventLog, { foreignKey: 'bus_id', as: 'events', onDelete: 'CASCADE' })
EventLog.belongsTo(Bus, { foreignKey: 'bus_id', as: 'bus' })

// Schedule associations
Schedule.hasMany(ScheduleRoute, { foreignKey: 'schedule_id', as: 'scheduleRoutes', onDelete: 'CASCADE' })
ScheduleRoute.belongsTo(Schedule, { foreignKey: 'schedule_id', as: 'schedule' })

Route.hasMany(ScheduleRoute, { foreignKey: 'route_id', as: 'scheduleRoutes', onDelete: 'CASCADE' })
ScheduleRoute.belongsTo(Route, { foreignKey: 'route_id', as: 'route' })

Bus.belongsToMany(Schedule, { through: BusSchedule, foreignKey: 'bus_id', otherKey: 'schedule_id', as: 'schedules' })
Schedule.belongsToMany(Bus, { through: BusSchedule, foreignKey: 'schedule_id', otherKey: 'bus_id', as: 'buses' })

Bus.hasMany(BusApiKey, { foreignKey: 'bus_id', as: 'apiKeys', onDelete: 'CASCADE' })
BusApiKey.belongsTo(Bus, { foreignKey: 'bus_id', as: 'bus' })

// Mobile Operations Associations
Bus.belongsTo(User, { foreignKey: 'managed_by', as: 'manager', onDelete: 'SET NULL' })

Schedule.hasMany(Ticket, { foreignKey: 'trip_id', as: 'tickets', onDelete: 'CASCADE' })
Ticket.belongsTo(Schedule, { foreignKey: 'trip_id', as: 'trip' })
Ticket.belongsTo(Bus, { foreignKey: 'bus_id', as: 'bus' })
Ticket.belongsTo(Stop, { foreignKey: 'from_stop_id', as: 'fromStop' })
Ticket.belongsTo(Stop, { foreignKey: 'to_stop_id', as: 'toStop' })
Ticket.belongsTo(User, { foreignKey: 'issued_by', as: 'issuer', onDelete: 'SET NULL' })

Bus.hasMany(Expense, { foreignKey: 'bus_id', as: 'expenses', onDelete: 'CASCADE' })
Expense.belongsTo(Bus, { foreignKey: 'bus_id', as: 'bus' })
Expense.belongsTo(Schedule, { foreignKey: 'trip_id', as: 'trip', onDelete: 'SET NULL' })
Expense.belongsTo(User, { foreignKey: 'recorded_by', as: 'recorder', onDelete: 'SET NULL' })

Bus.hasMany(ShiftSummary, { foreignKey: 'bus_id', as: 'shiftSummaries', onDelete: 'CASCADE' })
ShiftSummary.belongsTo(Bus, { foreignKey: 'bus_id', as: 'bus' })
ShiftSummary.belongsTo(User, { foreignKey: 'conductor_id', as: 'conductor', onDelete: 'SET NULL' })

// Per-bus staff assignments (owner fleet setup)
Bus.hasMany(BusStaff, { foreignKey: 'bus_id', as: 'staffAssignments', onDelete: 'CASCADE' })
BusStaff.belongsTo(Bus, { foreignKey: 'bus_id', as: 'bus' })
BusStaff.belongsTo(User, { foreignKey: 'user_id', as: 'user', onDelete: 'CASCADE' })
User.hasMany(BusStaff, { foreignKey: 'user_id', as: 'busAssignments', onDelete: 'CASCADE' })

// Trip timetable (time at each stop)
Schedule.hasMany(TripStopTime, { foreignKey: 'trip_id', as: 'stopTimes', onDelete: 'CASCADE' })
TripStopTime.belongsTo(Schedule, { foreignKey: 'trip_id', as: 'trip' })
TripStopTime.belongsTo(Stop, { foreignKey: 'stop_id', as: 'stop' })

export {
  sequelize,
  User,
  Group,
  Route,
  Bus,
  Stop,
  RouteStop,
  BusAssignment,
  HistoricalEta,
  EventLog,
  Schedule,
  ScheduleRoute,
  BusSchedule,
  BrandSetting,
  BusApiKey,
  State,
  District,
  Region,
  Schedule as Trip,
  Ticket,
  Expense,
  ShiftSummary,
  BusStaff,
  TripStopTime,
}
