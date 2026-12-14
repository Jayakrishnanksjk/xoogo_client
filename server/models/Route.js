import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

const Route = sequelize.define('Route', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  code: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
  },
  estimatedDuration: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  distance: {
    type: DataTypes.FLOAT,
    allowNull: true,
  },
  routeType: {
    type: DataTypes.ENUM('inbound', 'outbound'),
    defaultValue: 'inbound',
    field: 'route_type',
  },
  polyline: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  status: {
    type: DataTypes.ENUM('active', 'inactive'),
    defaultValue: 'active',
  },
  // Fleet (group) that owns this route. NULL = shared / created by admin.
  groupId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'group_id',
  }
}, {
  timestamps: true,
  underscored: true,
})

export default Route
