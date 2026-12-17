import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

const Stop = sequelize.define('Stop', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  nameMl: {
    type: DataTypes.STRING,
    allowNull: true,
    field: 'name_ml',
  },
  latitude: {
    type: DataTypes.DOUBLE,
    allowNull: false,
  },
  longitude: {
    type: DataTypes.DOUBLE,
    allowNull: false,
  },
  district: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  state: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  state_id: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  district_id: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  region_id: {
    type: DataTypes.UUID,
    allowNull: true,
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  status: {
    type: DataTypes.ENUM('active', 'inactive'),
    defaultValue: 'active',
  },
  sequenceOrder: {
    type: DataTypes.INTEGER,
    allowNull: true,
    field: 'sequence_order',
  },
  routeId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'route_id',
  },
  // Set when this stop was merged into another (a duplicate / misspelling). Never deleted.
  mergedIntoId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'merged_into_id',
  },
  mergedAt: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'merged_at',
  },
}, {
  timestamps: true,
  underscored: true,
})

export default Stop
