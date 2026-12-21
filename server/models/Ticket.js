import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

const Ticket = sequelize.define('Ticket', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  ticketCode: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true,
    field: 'ticket_code',
  },
  tripId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'trip_id',
  },
  busId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'bus_id',
  },
  fromStopId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'from_stop_id',
  },
  toStopId: {
    type: DataTypes.UUID,
    allowNull: false,
    field: 'to_stop_id',
  },
  fareAmount: {
    type: DataTypes.DECIMAL(10, 2),
    allowNull: false,
    field: 'fare_amount',
  },
  passengerCount: {
    type: DataTypes.INTEGER,
    defaultValue: 1,
    allowNull: false,
    field: 'passenger_count',
  },
  passengerType: {
    type: DataTypes.ENUM('full', 'half', 'student', 'senior', 'other'),
    defaultValue: 'full',
    allowNull: false,
    field: 'passenger_type',
  },
  paymentMethod: {
    type: DataTypes.ENUM('upi', 'cash'),
    defaultValue: 'cash',
    allowNull: false,
    field: 'payment_method',
  },
  paymentStatus: {
    type: DataTypes.ENUM('pending', 'paid', 'failed'),
    defaultValue: 'paid',
    allowNull: false,
    field: 'payment_status',
  },
  upiTxnRef: {
    type: DataTypes.STRING,
    allowNull: true,
    field: 'upi_txn_ref',
  },
  issuedBy: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'issued_by',
  },
  issuedAt: {
    type: DataTypes.DATE,
    defaultValue: DataTypes.NOW,
    allowNull: false,
    field: 'issued_at',
  },
  scannedAt: {
    type: DataTypes.DATE,
    allowNull: true,
    field: 'scanned_at',
  },
  // Same value on every row of one printed ticket (the machine's ticket number + a random part)
  printRef: {
    type: DataTypes.STRING(64),
    allowNull: true,
    field: 'print_ref',
  },
}, {
  tableName: 'tickets',
  timestamps: true,
  underscored: true,
})

export default Ticket
