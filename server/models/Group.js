import { DataTypes } from 'sequelize'
import sequelize from '../config/database.js'

const Group = sequelize.define('Group', {
  id: {
    type: DataTypes.UUID,
    defaultValue: DataTypes.UUIDV4,
    primaryKey: true,
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false,
    // Not unique: two owners can run fleets with the same name (scripts/allowSameFleetNames.sql)
  },
  code: {
    type: DataTypes.STRING,
    allowNull: true,
    unique: true,
  },
  description: {
    type: DataTypes.TEXT,
    allowNull: true,
  },
  status: {
    type: DataTypes.ENUM('active', 'inactive'),
    defaultValue: 'active',
  },
  ownerId: {
    type: DataTypes.UUID,
    allowNull: true,
    field: 'owner_id',
  }
}, {
  timestamps: true,
  underscored: true,
})

export default Group
