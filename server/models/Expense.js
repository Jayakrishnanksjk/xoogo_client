import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

const Expense = sequelize.define('Expense', {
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
  tripId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'trip_id',
  },
  category: {
    type: DataTypes.ENUM('fuel', 'maintenance', 'batta', 'toll', 'other', 'salary'),
    defaultValue: 'other',
    allowNull: false,
  },
  amount: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: false,
  },
  notes: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  recordedBy: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'recorded_by',
  },
  recordedAt: {
    type: DataTypes.DATE,
    defaultValue: DataTypes.NOW,
    allowNull: false,
    field: 'recorded_at',
  },
  // Deleted in the app: hidden everywhere, but the row is kept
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
  tableName: 'expenses',
  timestamps: true,
  underscored: true,
  defaultScope: { where: { deletedAt: null } },
})

export default Expense
