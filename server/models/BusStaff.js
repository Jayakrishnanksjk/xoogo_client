import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

// Staff (manager / driver / conductor) assigned to a specific bus.
// Table created by server/scripts/migrateOwnerFleet.sql
const BusStaff = sequelize.define('BusStaff', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  busId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'bus_id',
  },
  userId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'user_id',
  },
  role: {
    type: DataTypes.STRING(20),
    allowNull: false,
  },
}, {
  tableName: 'bus_staff',
  timestamps: true,
  underscored: true,
})

export default BusStaff
