import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

// Time at each stop of a trip (timetable). Table created by server/scripts/migrateFleetTimetable.sql
const TripStopTime = sequelize.define('TripStopTime', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  tripId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'trip_id',
  },
  stopId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'stop_id',
  },
  sequenceOrder: {
    type: DataTypes.INTEGER,
    allowNull: false,
    field: 'sequence_order',
  },
  arrivalTime: {
    type: DataTypes.TIME,
    allowNull: true,
    field: 'arrival_time',
  },
}, {
  tableName: 'trip_stop_times',
  timestamps: true,
  underscored: true,
})

export default TripStopTime
