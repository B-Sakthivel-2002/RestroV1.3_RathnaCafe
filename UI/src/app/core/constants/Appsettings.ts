import { Component } from "@angular/core";

export const appSetttings ='http://localhost:100/Resto/api/';

export class AppSettings {
  static apiUrl = '';
    static signalrUrl = '';
    static appName = '';
    static appDescription = '';
    static appLogo = '';
    static version = '';
    static taxInclusive = true;
}

// Express Stall orders use the order type with this name. Whether the menu entry and stall screen
// appear depends on the branch: branch.expressstall, returned as expressStall with the order types.
export const EXPRESS_STALL_NAME = 'express stall';
export function isExpressStallType(ot: any): boolean {
  return !!ot && ot.status !== false && (ot.ordertypename || '').trim().toLowerCase() === EXPRESS_STALL_NAME;
}

// export const isLoading =false;

export const menuList ={
  status: "success",
  message: "menu successful",
  menu: [
    {
      name: "Dine in",
      url: "/dinein",
      icon: "pi pi-calendar-plus icon",
      submenu: []
    },
    {
      name: "Club bills",
      url: "/club-bills",
      icon: "pi pi-users icon",
      submenu: []
    },
    {
      name: "Take away",
      url: "/order/0/0/2",
      icon: "pi pi-shopping-bag icon",
      submenu: []
    },
    {
      name: "Home Delivery",
      url: "/order/0/0/3",
      icon: "pi pi-truck icon",
      submenu: []
    },
        {
      name: "Report",
      url: "/dashboard",
      icon: "pi pi-chart-bar icon",
       submenu: [        
        {
          name: "Sales Report",
          url: "/sales-report",
          icon: ""
        },
        {
          name: "Item wise Report",
          url: "/item-wise-report",
          icon: ""
        },
         {
          name: "Order Report",
          url: "/order-report",
          icon: "preferences"
        },
        {
          name: "Captain wise Report",
          url: "/captain-wise-report",
          icon: ""
        },
        {
          name: "Cancellation Report",
          url: "/cancellation-report",
          icon: ""
        },
        {
          name: "Home Delivery Report",
          url: "/home-delivery-report",
          icon: ""
        },
        {
          name: "Customer wise Report",
          url: "/customer-wise-report",
          icon: ""
        },
        {
          name: "Customer Loyalty",
          url: "/customer-loyalty",
          icon: ""
        },
        {
          name: "Expenses & Cash",
          url: "/expenses-cash",
          icon: ""
        },{
          name: "Payment mode wise Report",
          url: "/payment-mode-wise-report",
          icon: ""
        },{
          name: "Complementary Report",
          url: "/complementary-report",
          icon: ""
        },{
          name: "Tax wise Report",
          url: "/tax-wise-report",
          icon: ""
        },{
          name: "Cancelled Bill Report",
          url: "/cancelled-bill-report",
          icon: ""
        },{
          name: "Discount Bill Report",
          url: "/discount-bill-report",
          icon: ""
        },{
          name: "Table wise Sales",
          url: "/table-sales-report",
          icon: ""
        },{
          name: "Occupied Table Report",
          url: "/table-occupancy-report",
          icon: ""
        },{
          name: "Statistical Report",
          url: "/statistical-report",
          icon: ""
        },{
          name: "Sales Chart",
          url: "/sales-chart",
          icon: ""
        },{
          name: "Sales Analysis",
          url: "/sales-analysis",
          icon: ""
        },{
          name: "Bill & KOT Changes",
          url: "/bill-changes-report",
          icon: ""
        },{
          name: "Branch Summary (HO)",
          url: "/branch-summary-report",
          icon: ""
        },{
          name: "Parcel Waiting Time",
          url: "/parcel-waiting-report",
          icon: ""
        },{
          name: "Captain Rewards",
          url: "/captain-rewards-report",
          icon: ""
        }
      ]
    },
       {
      name: "Master",
      url: "/master",
      icon: "pi pi-database icon",
      submenu: [
        {
          name: "Waitlist & Tables",
          url: "/waitlist",
          icon: ""
        },
        {
          name: "Dine-in setup",
          url: "/dinein-setup",
          icon: ""
        },
        {
          name: "Token Booking",
          url: "/token-booking",
          icon: ""
        },
        {
          name: "Token Display (TV)",
          url: "/token-display",
          icon: ""
        },
        {
          name: "Take-away Display (TV)",
          url: "/takeaway-display",
          icon: ""
        },
        {
          name: "Branch",
          url: "/branch",
          icon: "user"
        },
       {
          name: "Users",
          url: "/users",
          icon: "user"
        },
        {
          name: "Floors",
          url: "/floors",
          icon: "user"
        },
        {
          name: "Tables",
          url: "/tables",
          icon: "user"
        },
        {
          name: "Kitchens",
          url: "/kitchens",
          icon: "user"
        },
        {
          name: "Categories",
          url: "/categories",
          icon: "user"
        },
        {
          name: "Customers",
          url: "/customers",
          icon: "preferences"
        },
        {
          name: "Menu List",
          url: "/menu-list",
          icon: "preferences"
        },
        {
          name: "Orders Type",
          url: "/order-type",
          icon: "preferences"
        },
        {
          name: "Tax",
          url: "/tax",
          icon: "preferences"
        },
        {
          name: "Discount",
          url: "/discount",
          icon: "preferences"
        },
        {
          name: "Extra Charge",
          url: "/extra-charge",
          icon: "preferences"
        }
      ]
    },
    {
      name: "Settings",
      url: "/settings",
      icon: "pi pi-cog  icon",
      submenu: [                
        {
          name: "Mobile App Connect",
          url: "/settings/mobile-connect",
          icon: "preferences"
        },
        {
          name: "Theme",
          url: "/settings/theme",
          icon: "pi pi-palette"
        },
        {

          name: "Profile",
          url: "/settings/profile",
          icon: "user"
        },
        {
          name: "Logout",
          url: "/logout",
          icon: "preferences"
        }
      ]
    }
  ]
}



export const restaurants  = {
  "status": "success",
  "message": "Food menu retrieved successfully",
  "hotel": {
    "id": 101,
    "name": "The Grand Hotel",
    "location": "Downtown, City"
  },
  "menu": [
        {
          "id": 101,
          "name": "Veg Starters",
          "flag" :false,
          "orderDetail": [
            {
              "itemID": 1,
              "name":"Spring Rolls",
              "qty": 1,
              "price": 5.99,
              "sumOfPrice":5.99,
            },
            {
              "itemID": 2,
              "name":"Veg Biriyani",
              "qty": 1,
              "price": 20,
              "sumOfPrice":20,
            },
            {
              "itemID": 3,
              "name":"Mutton Biriyani",
              "qty": 1,
              "price": 200,
              "sumOfPrice":200,
            }
          ]
        },
        {
          "id": 102,
          "name": "Non-Veg Starters",
          "flag" :false,
          "orderDetail": [
            {
              "itemID": 6,
              "name": "Chicken Wings",
              "price": 8.99,
              "qty": 1,
              "sumOfPrice":8.99,
            },
            {
              "itemID": 8,
              "name": "Fish Fingers",
              "price": 9.99,
              "qty": 1,
              "sumOfPrice":9.99,
            }
          ]
        },
                {
          "id": 103,
          "name": "Veg Main Course",
          "flag" :false,
          "orderDetail": [
            {
              "itemID": 1005,
              "name": "Paneer Butter Masala",
              "price": 12.99,
              "qty": 1,
              "sumOfPrice":12.99,
            },
            {
              "itemID": 1007,
              "name": "Vegetable Biryani",
              "price": 10.99,
              "qty": 1,
              "sumOfPrice":10.99,
            }
          ]
        },
        {
          "id": 104,
          "name": "Non-Veg Main Course",
          "flag" :false,
          "orderDetail": [
            {
              "itemID": 1211,
              "name": "Mutton Butter Masala",
              "price": 12.99,
              "qty": 1,
              "sumOfPrice":12.99,
            },
            {
              "itemID": 1321,
              "name": "Veg Biryani",
              "price": 10.99,
              "qty": 1,
              "sumOfPrice":10.99,
            }
          ]
        }
      ]
}


export const captainMenuList ={
  status: "success",
  message: "menu successful",
  menu: [
    {
      name: "Dine in",
      url: "/dinein",
      icon: "pi pi-calendar-plus icon",
      submenu: []
    },
    {
      name: "Club bills",
      url: "/club-bills",
      icon: "pi pi-users icon",
      submenu: []
    },
    {
      name: "Take away",
      url: "/take-away",
      icon: "pi pi-shopping-bag icon",
      submenu: []
    },
    {
      name: "Home Delivery",
      url: "/home-delivery",
      icon: "pi pi-truck icon",
      submenu: []
    },
        {
      name: "Report",
      url: "/dashboard",
      icon: "pi pi-chart-bar icon",
      submenu: []
    },
       {
      name: "Master",
      url: "/master",
      icon: "pi pi-database icon",
      submenu: [
        {
          name: "Waitlist & Tables",
          url: "/waitlist",
          icon: ""
        },
        {
          name: "Token Booking",
          url: "/token-booking",
          icon: ""
        },
        {
          name: "Token Display (TV)",
          url: "/token-display",
          icon: ""
        },
        {
          name: "Take-away Display (TV)",
          url: "/takeaway-display",
          icon: ""
        },        
        
        {
          name: "Customers",
          url: "/customers",
          icon: "preferences"
        }
      ]
    },
    {
      name: "Settings",
      url: "/settings",
      icon: "pi pi-cog  icon",
      submenu: [        
        {
          name: "My Orders",
          url: "/order-histroy",
          icon: "preferences"
        },
        {
          name: "Theme",
          url: "/settings/theme",
          icon: "pi pi-palette"
        },
        {

          name: "Profile",
          url: "/settings/profile",
          icon: "user"
        },
        {
          name: "Logout",
          url: "/logout",
          icon: "preferences"
        }
      ]
    }
  ]
}


export const chefMenuList ={
  status: "success",
  message: "menu successful",
  menu: [
        {
      name: "Report",
      url: "/dashboard",
      icon: "pi pi-chart-bar icon",
      submenu: []
    },
       {
      name: "Master",
      url: "/master",
      icon: "pi pi-database icon",
      submenu: [        
        
        {
          name: "Customers",
          url: "/customers",
          icon: "preferences"
        }
      ]
    },
    {
      name: "Settings",
      url: "/settings",
      icon: "pi pi-cog  icon",
      submenu: [        
        {
          name: "My Orders",
          url: "/order-histroy",
          icon: "preferences"
        },
        {
          name: "Theme",
          url: "/settings/theme",
          icon: "pi pi-palette"
        },
        {

          name: "Profile",
          url: "/settings/profile",
          icon: "user"
        },
        {
          name: "Logout",
          url: "/logout",
          icon: "preferences"
        }
      ]
    }
  ]
}

// Dine-in seat flow: managers seat parties, club bills, approve with their PIN and see cancellations.
export const managerMenuList ={
  status: "success",
  message: "menu successful",
  menu: [
    { name: "Dine in", url: "/dinein", icon: "pi pi-calendar-plus icon", submenu: [] },
    { name: "Club bills", url: "/club-bills", icon: "pi pi-users icon", submenu: [] },
    ...chefMenuList.menu.map((m: any) => m.name === "Report"
      ? { ...m, submenu: [{ name: "Cancellation Report", url: "/cancellation-report", icon: "" }] }
      : m.name === "Master"
        ? { ...m, submenu: [{ name: "Dine-in setup", url: "/dinein-setup", icon: "" }, ...m.submenu] }
        : m)
  ]
}

// Cashier: club bills (quotation, final bill, settle, payment mode change) and the cancellation report.
export const cashierMenuList ={
  status: "success",
  message: "menu successful",
  menu: [
    { name: "Club bills", url: "/club-bills", icon: "pi pi-users icon", submenu: [] },
    ...chefMenuList.menu.map((m: any) => m.name === "Report"
      ? { ...m, submenu: [{ name: "Cancellation Report", url: "/cancellation-report", icon: "" }] }
      : m)
  ]
}
