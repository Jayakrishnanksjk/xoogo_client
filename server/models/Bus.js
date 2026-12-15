import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

const Bus = sequelize.define('Bus', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  regNumber: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
    field: 'reg_number',
  },
  simNumber: {
    type: DataTypes.STRING,
    allowNull: false,
    field: 'sim_number',
  },
  busType: {
    type: DataTypes.STRING,
    allowNull: false,
    field: 'bus_type',
  },
  contactName: {
    type: DataTypes.STRING,
    allowNull: false,
    field: 'contact_name',
  },
  contactNumber: {
    type: DataTypes.STRING,
    allowNull: false,
    field: 'contact_number',
  },
  chassisNumber: {
    type: DataTypes.STRING,
    allowNull: true,
    field: 'chassis_number',
  },
  model: {
    type: DataTypes.STRING,
    allowNull: true,
  },
  status: {
    type: DataTypes.ENUM('online', 'offline'),
    defaultValue: 'offline',
  },
  groupId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'group_id',
  },
  routeId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'route_id',
  },
  busId: {
    type: DataTypes.STRING,
    allowNull: true,
    unique: true,
    field: 'bus_id',
  },
  managedBy: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'managed_by',
  },
  displayName: {
    type: DataTypes.STRING,
    allowNull: true,
    field: 'display_name',
  },
  // Bus group name shown in the app (e.g. "Kochi Link"). Null = the fleet's name.
  busGroup: {
    type: DataTypes.STRING(120),
    allowNull: true,
    field: 'bus_group',
  },
  // Business on/off switch set by the owner (device online/offline is `status`)
  isActive: {
    type: DataTypes.BOOLEAN,
    allowNull: false,
    defaultValue: true,
    field: 'is_active',
  },
  // Deletion request from the owner's app: hidden everywhere until superadmin confirms or restores
  deletedAt: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'deleted_at',
  },
  deletedBy: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'deleted_by',
  },
}, {
  // Buses/trips marked for deletion are hidden from every normal query.
  // Use Model.unscoped() to see them (superadmin deletion requests).
  defaultScope: { where: { deletedAt: null } },
  timestamps: true,
  underscored: true,
})

export default Bus
