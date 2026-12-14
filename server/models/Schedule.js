import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

const Schedule = sequelize.define('Schedule', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  status: {
    type: DataTypes.ENUM('active', 'inactive'),
    defaultValue: 'active',
  },
  startTime: {
    type: DataTypes.TIME,
    allowNull: true,
  },
  endTime: {
    type: DataTypes.TIME,
    allowNull: true,
  },
  // Fleet (group) that owns this trip. NULL = shared / created by admin.
  groupId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'group_id',
  }
}, {
  tableName: 'trips',
  timestamps: true,
  underscored: true,
})

export default Schedule
