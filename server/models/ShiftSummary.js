import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

const ShiftSummary = sequelize.define('ShiftSummary', {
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
  conductorId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'conductor_id',
  },
  date: {
    type: DataTypes.DATEONLY,
    allowNull: false,
  },
  totalCollection: {
    type: DataTypes.DECIMAL(12, 2),
    defaultValue: 0,
    allowNull: false,
    field: 'total_collection',
  },
  upiTotal: {
    type: DataTypes.DECIMAL(12, 2),
    defaultValue: 0,
    allowNull: false,
    field: 'upi_total',
  },
  cashTotal: {
    type: DataTypes.DECIMAL(12, 2),
    defaultValue: 0,
    allowNull: false,
    field: 'cash_total',
  },
  totalExpenses: {
    type: DataTypes.DECIMAL(12, 2),
    defaultValue: 0,
    allowNull: false,
    field: 'total_expenses',
  },
  netCashHandover: {
    type: DataTypes.DECIMAL(12, 2),
    defaultValue: 0,
    allowNull: false,
    field: 'net_cash_handover',
  },
  ticketsIssued: {
    type: DataTypes.INTEGER,
    defaultValue: 0,
    allowNull: false,
    field: 'tickets_issued',
  },
  closedAt: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'closed_at',
  },
  status: {
    type: DataTypes.ENUM('open', 'closed', 'verified'),
    defaultValue: 'open',
    allowNull: false,
  },
}, {
  tableName: 'shift_summaries',
  timestamps: true,
  underscored: true,
})

export default ShiftSummary
